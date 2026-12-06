package com.sheguard.app.service

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.sheguard.app.network.LocationUpdateRequest
import com.sheguard.app.network.SheguardApiClient
import com.sheguard.app.network.TelemetryRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class LocationTrackingService : Service() {

    companion object {
        const val CHANNEL_ID = "sheguard_tracking_channel"
        const val EXTRA_TOKEN = "extra_token"
        const val EXTRA_JOURNEY_ID = "extra_journey_id"
        const val ACTION_LOCATION_STATUS = "com.sheguard.app.LOCATION_STATUS"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var fusedClient: FusedLocationProviderClient
    private var locationCallback: LocationCallback? = null
    private var bearerToken: String = ""
    private var journeyId: String? = null

    override fun onCreate() {
        super.onCreate()
        fusedClient = LocationServices.getFusedLocationProviderClient(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        bearerToken = intent?.getStringExtra(EXTRA_TOKEN)?.let { "Bearer $it" } ?: ""
        journeyId = intent?.getStringExtra(EXTRA_JOURNEY_ID)

        startForeground(1001, buildNotification("SHEGUARD Live Route Guard Active"))
        startLocationStream()
        return START_STICKY
    }

    @SuppressLint("MissingPermission")
    private fun startLocationStream() {
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000L)
            .setMinUpdateIntervalMillis(3000L)
            .build()

        locationCallback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                val loc = result.lastLocation ?: return
                val battery = getBatteryPercent()
                scope.launch {
                    try {
                        val jId = journeyId
                        if (!jId.isNullOrBlank()) {
                            val res = SheguardApiClient.api.updateLocation(
                                jId,
                                LocationUpdateRequest(
                                    lat = loc.latitude,
                                    lng = loc.longitude,
                                    accuracy = loc.accuracy
                                )
                            )
                            sendBroadcast(Intent(ACTION_LOCATION_STATUS).apply {
                                putExtra("status", res.status)
                                putExtra("distance", res.distanceFromRouteMeters)
                                putExtra("progress", res.progressPercent)
                                putExtra("requiresConfirmation", res.requiresConfirmation)
                                putExtra("lat", loc.latitude)
                                putExtra("lng", loc.longitude)
                            })
                        }
                        if (bearerToken.isNotBlank()) {
                            SheguardApiClient.api.sendTelemetry(
                                bearerToken,
                                TelemetryRequest(
                                    journeyId = journeyId,
                                    lat = loc.latitude,
                                    lng = loc.longitude,
                                    batteryPercent = battery
                                )
                            )
                        }
                    } catch (_: Exception) {
                        // Retry automatically on next 5s location ping
                    }
                }
            }
        }

        locationCallback?.let {
            fusedClient.requestLocationUpdates(request, it, Looper.getMainLooper())
        }
    }

    private fun getBatteryPercent(): Int {
        val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY).coerceIn(0, 100)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "SHEGUARD Live Journey Tracking",
                NotificationManager.IMPORTANCE_LOW
            )
            val mgr = getSystemService(NotificationManager::class.java)
            mgr.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("SHEGUARD Protection Active")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        locationCallback?.let { fusedClient.removeLocationUpdates(it) }
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
