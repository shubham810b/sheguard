package com.sheguard.app.network

import com.sheguard.app.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path

data class LatLngPoint(val lat: Double, val lng: Double, val label: String? = null)

data class LoginRequest(val email: String, val password: String)
data class UserDto(val id: String, val name: String, val email: String, val role: String, val pairingCode: String)
data class AuthResponse(val token: String, val user: UserDto)

data class StartJourneyRequest(
    val userId: String,
    val userName: String,
    val origin: LatLngPoint,
    val destination: LatLngPoint,
    val routePath: List<LatLngPoint>,
    val notifyContactsOnStart: Boolean = true,
    val source: String = "android"
)

data class JourneyDto(
    val id: String,
    val status: String,
    val distanceFromRouteMeters: Int,
    val progressPercent: Int,
    val routePath: List<LatLngPoint>
)

data class StartJourneyResponse(val journey: JourneyDto)

data class LocationUpdateRequest(
    val lat: Double,
    val lng: Double,
    val accuracy: Float?,
    val source: String = "android"
)

data class LocationUpdateResponse(
    val journeyId: String,
    val status: String,
    val distanceFromRouteMeters: Int,
    val progressPercent: Int,
    val requiresConfirmation: Boolean
)

data class ConfirmDeviationRequest(val action: String)

data class TelemetryRequest(
    val journeyId: String?,
    val lat: Double,
    val lng: Double,
    val batteryPercent: Int,
    val gpsPermission: String = "always"
)

data class SosRequest(
    val journeyId: String?,
    val userId: String?,
    val userName: String?,
    val location: LatLngPoint,
    val reason: String = "Android Hardware / App SOS Triggered"
)

interface SheguardApi {
    @POST("api/auth/login")
    suspend fun login(@Body body: LoginRequest): AuthResponse

    @POST("api/journeys/start")
    suspend fun startJourney(
        @Header("Authorization") bearer: String,
        @Body body: StartJourneyRequest
    ): StartJourneyResponse

    @POST("api/journeys/{id}/location")
    suspend fun updateLocation(
        @Path("id") journeyId: String,
        @Body body: LocationUpdateRequest
    ): LocationUpdateResponse

    @POST("api/journeys/{id}/confirm-deviation")
    suspend fun confirmDeviation(
        @Path("id") journeyId: String,
        @Body body: ConfirmDeviationRequest
    ): Map<String, Any>

    @POST("api/journeys/{id}/stop")
    suspend fun stopJourney(@Path("id") journeyId: String): Map<String, Any>

    @POST("api/android/telemetry")
    suspend fun sendTelemetry(
        @Header("Authorization") bearer: String,
        @Body body: TelemetryRequest
    ): Map<String, Any>

    @POST("api/alerts/sos")
    suspend fun triggerSos(
        @Header("Authorization") bearer: String,
        @Body body: SosRequest
    ): Map<String, Any>
}

object SheguardApiClient {
    val api: SheguardApi by lazy {
        val logging = HttpLoggingInterceptor().apply {
            level = HttpLoggingInterceptor.Level.BASIC
        }
        val client = OkHttpClient.Builder()
            .addInterceptor(logging)
            .build()

        Retrofit.Builder()
            .baseUrl(BuildConfig.SHEGUARD_BASE_URL)
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(SheguardApi::class.java)
    }
}
