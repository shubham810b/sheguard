(() => {
  "use strict";

  const SPRING_OMEGA = 9.5;
  const REDUCED_MOTION_OMEGA = 24.0;
  const AUTO_PLAY_DURATION_SEC = 6.5;
  const CROP_TOP = 0.1;
  const CROP_BOTTOM = 0.1;
  const CROP_HEIGHT_RATIO = 1 - CROP_TOP - CROP_BOTTOM;

  const heroSection = document.getElementById("top");
  const stickyStage = document.getElementById("hero-sticky-stage");
  const video = document.getElementById("hero-scroll-video");
  const progressFill = document.getElementById("hero-progress-fill");
  const scrollCue = document.getElementById("hero-scroll-cue");
  const playButton = document.getElementById("hero-toggle-play");
  const headerEl = document.querySelector(".hr-nav");

  if (!heroSection || !stickyStage || !video) {
    return;
  }

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const mobilePerfQuery = window.matchMedia("(max-width: 900px), (pointer: coarse)");
  let prefersReducedMotion = reducedMotionQuery.matches;
  let isMobileLite = mobilePerfQuery.matches;
  reducedMotionQuery.addEventListener("change", (event) => {
    prefersReducedMotion = event.matches;
    scheduleLoop();
  });
  mobilePerfQuery.addEventListener("change", (event) => {
    isMobileLite = event.matches;
    applyPerfMode();
  });

  function applyPerfMode() {
    if (isMobileLite) {
      stopAutoPlay();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      video.preload = "none";
      video.style.clipPath = "";
      video.style.webkitMaskImage = "";
      video.style.maskImage = "";
      video.style.width = "";
      video.style.height = "";
      video.style.left = "";
      video.style.top = "";
      video.style.objectFit = "";
    } else {
      stickyStage.classList.remove("is-mobile-video-playing");
      if (video.preload === "none") {
        video.preload = "auto";
        video.load();
      }
      applyLayout();
      scheduleLoop();
    }
  }

  let targetProgress = 0;
  let smoothProgress = 0;
  let velocity = 0;
  let rafId = 0;
  let lastTimestamp = 0;
  let pendingSeek = false;
  let isAutoPlaying = false;
  let autoPlayLastTs = 0;
  let autoPlayScrollFloat = 0;
  let prevHtmlScrollBehavior = "";
  let prevBodyScrollBehavior = "";

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function isHeroActive() {
    return (
      !isMobileLite &&
      !document.body.classList.contains("is-standalone-app") &&
      heroSection.offsetParent !== null
    );
  }

  function getNavOffset() {
    if (!headerEl) return 63;
    const h = Math.round(headerEl.getBoundingClientRect().height);
    return h > 0 ? h : 63;
  }

  function getHeroBounds() {
    const navOffset = getNavOffset();
    const stickyRange = Math.max(1, heroSection.offsetHeight - stickyStage.offsetHeight);
    const rect = heroSection.getBoundingClientRect();
    const heroTopDoc = rect.top + window.scrollY;
    const scrollStart = Math.max(0, heroTopDoc - navOffset);
    const scrollEnd = scrollStart + stickyRange;
    return { navOffset, stickyRange, scrollStart, scrollEnd };
  }

  function getHeroScrollProgress() {
    if (!isHeroActive()) return 0;
    const { scrollStart, stickyRange } = getHeroBounds();
    return clamp((window.scrollY - scrollStart) / stickyRange, 0, 1);
  }

  function updateHud(rawProgress) {
    const p = clamp(rawProgress, 0, 1);
    if (progressFill) {
      progressFill.style.transform = `scaleX(${p.toFixed(4)})`;
    }
    if (scrollCue) {
      scrollCue.classList.toggle("is-hidden", p > 0.02 || isAutoPlaying);
    }
  }

  function applyLayout() {
    const navOffset = getNavOffset();
    document.documentElement.style.setProperty("--hero-nav-offset", `${navOffset}px`);
    if (isMobileLite) return;

    const vw = stickyStage.clientWidth || window.innerWidth;
    const vh = stickyStage.clientHeight || Math.max(1, window.innerHeight - navOffset);
    const iw = video.videoWidth || 1280;
    const ih = video.videoHeight || 720;
    const croppedH = Math.max(1, ih * CROP_HEIGHT_RATIO);

    const canvasAspect = vw / Math.max(1, vh);
    const isPortraitOrStacked = canvasAspect < 1.0 || vw <= 900;

    let scale;
    let focalX;
    let focalY;

    if (!isPortraitOrStacked) {
      scale = Math.max(vw / iw, vh / croppedH);
      focalX = 0.08;
      focalY = 0.5;
    } else {
      const containScale = vw / iw;
      const coverScale = vh / croppedH;
      scale = containScale + (coverScale - containScale) * 0.42;
      focalX = 0.56;
      focalY = 0.14;
    }

    const fullW = iw * scale;
    const fullH = ih * scale;
    const croppedDisplayH = croppedH * scale;
    const cropTopPx = ih * CROP_TOP * scale;

    const drawX = (vw - fullW) * focalX;
    const drawY = (vh - croppedDisplayH) * focalY - cropTopPx;

    video.style.width = `${fullW}px`;
    video.style.height = `${fullH}px`;
    video.style.left = `${drawX}px`;
    video.style.top = `${drawY}px`;
    video.style.right = "auto";
    video.style.bottom = "auto";
    video.style.objectFit = "fill";

    const topClipPct = CROP_TOP * 100;
    const botClipPct = CROP_BOTTOM * 100;
    video.style.clipPath = `inset(${topClipPct}% 0 ${botClipPct}% 0)`;

    if (isPortraitOrStacked) {
      const mask = `linear-gradient(to bottom, transparent ${topClipPct}%, #000 ${topClipPct + 11}%, #000 ${100 - botClipPct - 11}%, transparent ${100 - botClipPct}%)`;
      video.style.webkitMaskImage = mask;
      video.style.maskImage = mask;
    } else {
      video.style.webkitMaskImage = "";
      video.style.maskImage = "";
    }
  }

  function syncVideoTime() {
    if (isMobileLite || !Number.isFinite(video.duration) || video.duration <= 0 || video.readyState < 1) {
      return;
    }
    const maxTime = Math.max(0, video.duration - 0.008);
    const desired = clamp(smoothProgress, 0, 1) * maxTime;
    if (Math.abs(video.currentTime - desired) <= 0.012) {
      return;
    }
    if (video.seeking) {
      pendingSeek = true;
      return;
    }
    pendingSeek = false;
    video.currentTime = desired;
  }

  function restoreScrollBehavior() {
    document.documentElement.style.scrollBehavior = prevHtmlScrollBehavior;
    document.body.style.scrollBehavior = prevBodyScrollBehavior;
  }

  function stopAutoPlay() {
    if (!isAutoPlaying) return;
    isAutoPlaying = false;
    autoPlayLastTs = 0;
    restoreScrollBehavior();
    if (playButton) {
      playButton.dataset.playing = "false";
      playButton.setAttribute("aria-pressed", "false");
      const label = playButton.querySelector(".hero-hud-label");
      if (label) label.textContent = "Play";
    }
    updateHud(smoothProgress);
  }

  function startAutoPlay() {
    if (!isHeroActive()) return;
    const { scrollStart, scrollEnd, stickyRange } = getHeroBounds();

    prevHtmlScrollBehavior = document.documentElement.style.scrollBehavior;
    prevBodyScrollBehavior = document.body.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = "auto";
    document.body.style.scrollBehavior = "auto";

    if (window.scrollY >= scrollEnd - 4 || window.scrollY < scrollStart) {
      window.scrollTo({ top: scrollStart, behavior: "instant" });
      targetProgress = 0;
      smoothProgress = 0;
      velocity = 0;
    } else {
      targetProgress = clamp((window.scrollY - scrollStart) / stickyRange, 0, 1);
      smoothProgress = targetProgress;
    }

    autoPlayScrollFloat = clamp(window.scrollY, scrollStart, scrollEnd);
    isAutoPlaying = true;
    autoPlayLastTs = 0;
    if (playButton) {
      playButton.dataset.playing = "true";
      playButton.setAttribute("aria-pressed", "true");
      const label = playButton.querySelector(".hero-hud-label");
      if (label) label.textContent = "Pause";
    }
    updateHud(smoothProgress);
    scheduleLoop();
  }

  function tick(now) {
    rafId = 0;

    if (!isHeroActive()) {
      stopAutoPlay();
      lastTimestamp = 0;
      return;
    }

    if (isAutoPlaying) {
      const autoDt = autoPlayLastTs
        ? Math.min(0.05, Math.max(0.001, (now - autoPlayLastTs) / 1000))
        : 1 / 60;
      autoPlayLastTs = now;
      const { scrollStart, scrollEnd, stickyRange } = getHeroBounds();
      const speedPxPerSec = stickyRange / AUTO_PLAY_DURATION_SEC;
      autoPlayScrollFloat = Math.min(scrollEnd, autoPlayScrollFloat + speedPxPerSec * autoDt);
      window.scrollTo({ top: autoPlayScrollFloat, behavior: "instant" });
      targetProgress = clamp((autoPlayScrollFloat - scrollStart) / stickyRange, 0, 1);

      if (autoPlayScrollFloat >= scrollEnd - 0.5) {
        stopAutoPlay();
      }
    }

    const dt = lastTimestamp
      ? Math.min(0.05, Math.max(0.0005, (now - lastTimestamp) / 1000))
      : 1 / 60;
    lastTimestamp = now;

    const offset = smoothProgress - targetProgress;
    let settled = Math.abs(offset) < 0.00004 && Math.abs(velocity) < 0.0002;

    if (settled) {
      smoothProgress = targetProgress;
      velocity = 0;
    } else {
      const omega = prefersReducedMotion ? REDUCED_MOTION_OMEGA : SPRING_OMEGA;
      const exp = Math.exp(-omega * dt);
      const j1 = velocity + omega * offset;
      const nextOffset = exp * (offset + j1 * dt);
      velocity = exp * (velocity - omega * j1 * dt);
      smoothProgress = clamp(targetProgress + nextOffset, 0, 1);

      if ((smoothProgress === 0 && velocity < 0) || (smoothProgress === 1 && velocity > 0)) {
        velocity = 0;
      }

      if (Math.abs(smoothProgress - targetProgress) < 0.00004 && Math.abs(velocity) < 0.0002) {
        smoothProgress = targetProgress;
        velocity = 0;
        settled = true;
      }
    }

    syncVideoTime();
    updateHud(smoothProgress);

    if ((!settled || isAutoPlaying) && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    } else {
      lastTimestamp = 0;
    }
  }

  function scheduleLoop() {
    if (!rafId && !document.hidden && isHeroActive()) {
      rafId = requestAnimationFrame(tick);
    }
  }

  video.addEventListener("loadedmetadata", () => {
    video.pause();
    applyLayout();
    targetProgress = getHeroScrollProgress();
    smoothProgress = targetProgress;
    syncVideoTime();
    updateHud(smoothProgress);
  });

  video.addEventListener("seeked", () => {
    if (pendingSeek) {
      pendingSeek = false;
      syncVideoTime();
    }
  });

  window.addEventListener("wheel", stopAutoPlay, { passive: true });
  window.addEventListener("touchstart", stopAutoPlay, { passive: true });
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".hero-hud-controls, .hero-scroll-cue")
      ) {
        return;
      }
      stopAutoPlay();
    },
    { passive: true }
  );

  window.addEventListener(
    "scroll",
    () => {
      if (!isAutoPlaying && isHeroActive()) {
        targetProgress = getHeroScrollProgress();
        scheduleLoop();
      }
    },
    { passive: true }
  );

  if (playButton) {
    playButton.addEventListener("click", () => {
      if (isMobileLite) {
        if (video.paused) {
          stickyStage.classList.add("is-mobile-video-playing");
          video.loop = true;
          if (video.preload === "none") {
            video.preload = "auto";
          }
          video.play().catch(() => {});
          playButton.dataset.playing = "true";
          playButton.setAttribute("aria-pressed", "true");
          const label = playButton.querySelector(".hero-hud-label");
          if (label) label.textContent = "Pause";
        } else {
          video.pause();
          stickyStage.classList.remove("is-mobile-video-playing");
          playButton.dataset.playing = "false";
          playButton.setAttribute("aria-pressed", "false");
          const label = playButton.querySelector(".hero-hud-label");
          if (label) label.textContent = "Play";
        }
        return;
      }
      if (isAutoPlaying) stopAutoPlay();
      else startAutoPlay();
    });
  }

  if (scrollCue) {
    scrollCue.addEventListener("click", () => {
      startAutoPlay();
    });
  }

  window.addEventListener("keydown", (event) => {
    if (!isHeroActive()) return;

    const target = event.target;
    const isInteractiveInput =
      target instanceof Element &&
      Boolean(target.closest("input, textarea, select, [contenteditable], button, a"));
    const hasOpenModal = Boolean(document.querySelector(".modal-backdrop:not(.hidden)"));

    if (event.code === "Space" && !event.repeat && !isInteractiveInput && !hasOpenModal) {
      const { scrollEnd } = getHeroBounds();
      if (window.scrollY <= scrollEnd - 12 || isAutoPlaying) {
        event.preventDefault();
        if (isAutoPlaying) stopAutoPlay();
        else startAutoPlay();
      }
    } else if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) {
      stopAutoPlay();
    }
  });

  function handleResize() {
    applyLayout();
    if (isAutoPlaying) {
      const { scrollStart, stickyRange } = getHeroBounds();
      autoPlayScrollFloat = scrollStart + getHeroScrollProgress() * stickyRange;
    }
  }

  window.addEventListener("resize", handleResize, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", handleResize, { passive: true });
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      lastTimestamp = 0;
      autoPlayLastTs = 0;
      scheduleLoop();
    }
  });

  video.pause();
  applyPerfMode();
  targetProgress = getHeroScrollProgress();
  smoothProgress = targetProgress;
  applyLayout();
  updateHud(smoothProgress);
})();
