package com.mema.journey;

import org.json.JSONArray;
import org.json.JSONObject;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Locale;

final class DarwinWidgetData {
    private static final ZoneId LONDON = ZoneId.of("Europe/London");

    private static String stationKey(String name) {
        return name.toLowerCase(Locale.ROOT)
                .replaceFirst("\\s+(?:(?:railway|rail|overground)\\s+)?station$", "")
                .replaceAll("[^a-z0-9]", "");
    }

    static long expectedAt(String clock, long now) {
        if (!clock.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")) return 0;
        LocalTime time = LocalTime.parse(clock);
        LocalDate today = Instant.ofEpochMilli(now).atZone(LONDON).toLocalDate();
        long found = 0;
        for (LocalDate day : new LocalDate[]{ today, today.plusDays(1) }) {
            LocalDateTime local = day.atTime(time);
            for (ZoneOffset offset : LONDON.getRules().getValidOffsets(local)) {
                long at = local.toInstant(offset).toEpochMilli();
                if (at < now || at > now + 90 * 60_000L) continue;
                if (found != 0) return 0; // Two actual instants for one clock in the autumn repeat.
                found = at;
            }
        }
        return found;
    }

    static JSONObject snapshot(JSONObject payload, Station selected, long now) throws Exception {
        JSONObject station = payload.optJSONObject("station");
        JSONArray departures = payload.optJSONArray("departures");
        long at = WidgetData.tflInstant(payload.optString("lastUpdate"));
        String crs = station == null ? "" : station.optString("crs");
        if (!"darwin".equals(payload.optString("source")) || !payload.has("warming") || payload.optBoolean("warming")
                || !crs.matches("[A-Z]{3}") || !stationKey(selected.name).equals(stationKey(station.optString("name")))
                || departures == null || at <= 0 || now - at > 90_000 || at > now + 30_000) {
            throw new TflClient.SourceException("DARWIN_BOARD_UNVERIFIED");
        }
        JSONArray arrivals = new JSONArray();
        for (int i = 0; i < Math.min(departures.length(), 40); i++) {
            JSONObject row = departures.optJSONObject(i);
            if (row == null || row.optBoolean("cancelled") || !"forecast".equals(row.optString("forecastStatus"))) continue;
            String destination = WidgetData.clean(row.optString("destination", ""));
            long expected = expectedAt(row.optString("expectedTime", ""), now);
            if (destination.isEmpty() || expected == 0) continue;
            String platform = row.optString("platform", "");
            arrivals.put(new JSONObject().put("naptanId", selected.id).put("timestamp", Instant.ofEpochMilli(at).toString())
                    .put("expectedArrival", Instant.ofEpochMilli(expected).toString()).put("destinationName", destination)
                    .put("vehicleId", row.optString("rid", "")).put("lineName", "National Rail").put("lineId", "national-rail")
                    .put("modeName", "national-rail").put("platformName", platform.matches("[0-9]{1,3}[A-Za-z]?") ? platform : ""));
        }
        return new JSONObject().put("checkedAt", Math.min(at, now)).put("arrivals", arrivals)
                .put("ids", new JSONArray().put(selected.id)).put("source", "Darwin")
                .put("alert", "National Rail / Darwin").put("partial", false).put("alertsVerified", false);
    }
}
