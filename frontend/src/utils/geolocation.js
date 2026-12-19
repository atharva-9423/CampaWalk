/**
 * Fast geolocation helper:
 * Uses recent cached/network position first (`maximumAge: 60000`, `enableHighAccuracy: false`)
 * so browsers return live coordinates near-instantly instead of stalling 8–10s for a GPS lock.
 */
export function requestFastLocation(onSuccess, onError) {
  if (!navigator.geolocation) {
    onError('Geolocation is unavailable in this browser. Type a starting point instead.');
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      onSuccess({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        onError('Location permission denied. Type your starting point manually.');
        return;
      }
      // Single quick fallback try with relaxed timeout
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          onSuccess({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          });
        },
        () => {
          onError('Could not acquire GPS location. Enter your starting point manually.');
        },
        { enableHighAccuracy: false, maximumAge: 300000, timeout: 6000 }
      );
    },
    { enableHighAccuracy: false, maximumAge: 60000, timeout: 4500 }
  );
}
