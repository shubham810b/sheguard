package com.sheguard.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.*
import com.sheguard.app.network.*
import com.sheguard.app.service.LocationTrackingService
import kotlinx.coroutines.launch

private val NavyPrimary = Color(0xFF07090D)
private val PurplePrimary = Color(0xFF1EC86D)
private val BgLight = Color(0xFFFFFFFF)
private val CoralSos = Color(0xFFF43F5E)
private val GreenSafe = Color(0xFF1EC86D)
private val ObsidianCard = Color(0xFF11161F)

class MainActivity : ComponentActivity() {

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val perms = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        permissionLauncher.launch(perms.toTypedArray())

        setContent {
            SheguardAndroidApp(
                onStartService = { token, journeyId ->
                    val intent = Intent(this, LocationTrackingService::class.java).apply {
                        putExtra(LocationTrackingService.EXTRA_TOKEN, token)
                        putExtra(LocationTrackingService.EXTRA_JOURNEY_ID, journeyId)
                    }
                    ContextCompat.startForegroundService(this, intent)
                },
                onStopService = {
                    stopService(Intent(this, LocationTrackingService::class.java))
                },
                context = this
            )
        }
    }
}

@Composable
fun SheguardAndroidApp(
    onStartService: (String, String) -> Unit,
    onStopService: () -> Unit,
    context: Context
) {
    val scope = rememberCoroutineScope()
    var token by remember { mutableStateOf("") }
    var user by remember { mutableStateOf<UserDto?>(null) }
    var journeyId by remember { mutableStateOf<String?>(null) }
    var statusLabel by remember { mutableStateOf("Not Started") }
    var distanceMeters by remember { mutableIntStateOf(0) }
    var progressPct by remember { mutableIntStateOf(0) }
    var currentLatLng by remember { mutableStateOf(LatLng(12.9784, 77.6408)) }
    var showDeviationDialog by remember { mutableStateOf(false) }
    var feedbackMsg by remember { mutableStateOf("") }

    val plannedRoute = remember {
        listOf(
            LatLng(12.9784, 77.6408),
            LatLng(12.9770, 77.6237),
            LatLng(12.9756, 77.6066)
        )
    }

    DisposableEffect(Unit) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                intent ?: return
                statusLabel = intent.getStringExtra("status") ?: "on_track"
                distanceMeters = intent.getIntExtra("distance", 0)
                progressPct = intent.getIntExtra("progress", 0)
                showDeviationDialog = intent.getBooleanExtra("requiresConfirmation", false)
                val lat = intent.getDoubleExtra("lat", currentLatLng.latitude)
                val lng = intent.getDoubleExtra("lng", currentLatLng.longitude)
                currentLatLng = LatLng(lat, lng)
            }
        }
        ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(LocationTrackingService.ACTION_LOCATION_STATUS),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        onDispose { context.unregisterReceiver(receiver) }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = BgLight) {
        Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth().background(NavyPrimary, RoundedCornerShape(16.dp)).padding(16.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text("SHEGUARD", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text(
                        user?.let { "${it.name} · 100m Radar Armed" } ?: "Sign in to sync live route protection",
                        color = PurplePrimary,
                        fontSize = 12.sp
                    )
                }
                if (user == null) {
                    Button(
                        onClick = {
                            scope.launch {
                                try {
                                    val res = SheguardApiClient.api.login(
                                        LoginRequest("priya@sheguard.app", "Password123!")
                                    )
                                    token = res.token
                                    user = res.user
                                    feedbackMsg = "Signed in as ${res.user.name}"
                                } catch (e: Exception) {
                                    feedbackMsg = "Backend connect error: ${e.message}"
                                }
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = PurplePrimary)
                    ) {
                        Text("Demo Login")
                    }
                }
            }

            Spacer(Modifier.height(12.dp))

            // Google Map Compose Card
            Card(
                modifier = Modifier.fillMaxWidth().weight(1f),
                shape = RoundedCornerShape(18.dp)
            ) {
                val cameraState = rememberCameraPositionState {
                    position = CameraPosition.fromLatLngZoom(currentLatLng, 14f)
                }
                GoogleMap(modifier = Modifier.fillMaxSize(), cameraPositionState = cameraState) {
                    Polyline(points = plannedRoute, color = PurplePrimary, width = 12f)
                    Marker(state = MarkerState(position = currentLatLng), title = "Current GPS")
                    Marker(state = MarkerState(position = plannedRoute.last()), title = "Destination")
                }
            }

            Spacer(Modifier.height(12.dp))

            // Metrics & Controls (Obsidian Card on Crisp White Surface)
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = ObsidianCard),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Status: $statusLabel", fontWeight = FontWeight.Bold, color = Color.White)
                        Text("$progressPct% · ${distanceMeters}m / 100m", color = GreenSafe, fontWeight = FontWeight.SemiBold)
                    }
                    if (feedbackMsg.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(feedbackMsg, fontSize = 12.sp, color = Color(0xFF777F92))
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            modifier = Modifier.weight(1f),
                            enabled = user != null && journeyId == null,
                            colors = ButtonDefaults.buttonColors(containerColor = PurplePrimary),
                            onClick = {
                                val u = user ?: return@Button
                                scope.launch {
                                    val started = SheguardApiClient.api.startJourney(
                                        "Bearer $token",
                                        StartJourneyRequest(
                                            userId = u.id,
                                            userName = u.name,
                                            origin = LatLngPoint(12.9784, 77.6408, "Indiranagar"),
                                            destination = LatLngPoint(12.9756, 77.6066, "MG Road"),
                                            routePath = plannedRoute.map { LatLngPoint(it.latitude, it.longitude) }
                                        )
                                    )
                                    journeyId = started.journey.id
                                    statusLabel = "on_track"
                                    onStartService(token, started.journey.id)
                                    feedbackMsg = "Foreground tracking started!"
                                }
                            }
                        ) {
                            Text("Start Guard")
                        }

                        Button(
                            modifier = Modifier.weight(1f),
                            enabled = journeyId != null,
                            colors = ButtonDefaults.buttonColors(containerColor = NavyPrimary),
                            onClick = {
                                val jId = journeyId ?: return@Button
                                scope.launch {
                                    SheguardApiClient.api.stopJourney(jId)
                                    onStopService()
                                    journeyId = null
                                    statusLabel = "completed"
                                    feedbackMsg = "Journey stopped safely."
                                }
                            }
                        ) {
                            Text("Stop")
                        }

                        Button(
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(containerColor = CoralSos),
                            onClick = {
                                scope.launch {
                                    SheguardApiClient.api.triggerSos(
                                        "Bearer $token",
                                        SosRequest(
                                            journeyId = journeyId,
                                            userId = user?.id,
                                            userName = user?.name,
                                            location = LatLngPoint(currentLatLng.latitude, currentLatLng.longitude)
                                        )
                                    )
                                    feedbackMsg = "EMERGENCY SOS DISPATCHED!"
                                }
                            }
                        ) {
                            Text("SOS", fontWeight = FontWeight.ExtraBold)
                        }
                    }
                }
            }
        }
    }

    if (showDeviationDialog && journeyId != null) {
        AlertDialog(
            onDismissRequest = {},
            title = { Text("Route Deviation Detected") },
            text = { Text("You are ${distanceMeters}m from your planned route. Are you safe?") },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = GreenSafe),
                    onClick = {
                        val jId = journeyId ?: return@Button
                        scope.launch {
                            SheguardApiClient.api.confirmDeviation(jId, ConfirmDeviationRequest("safe"))
                            showDeviationDialog = false
                        }
                    }
                ) { Text("Yes, I'm Safe") }
            },
            dismissButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = CoralSos),
                    onClick = {
                        val jId = journeyId ?: return@Button
                        scope.launch {
                            SheguardApiClient.api.confirmDeviation(jId, ConfirmDeviationRequest("alert"))
                            showDeviationDialog = false
                        }
                    }
                ) { Text("Send SOS Alert") }
            }
        )
    }
}
