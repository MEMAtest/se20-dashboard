package com.mema.journey;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.time.Instant;
import java.util.Set;
import static org.junit.Assert.*;

public class DarwinWidgetDataTest {
    private final long now = Instant.parse("2026-12-23T12:00:00Z").toEpochMilli();
    private final Station station = new Station("910GPNGEE", "Penge East Rail Station", 51.419334, -0.05422, "");

    private JSONObject board() throws Exception {
        JSONObject row = new JSONObject().put("destination", "London Victoria").put("platform", "1")
                .put("expectedTime", "12:06").put("forecastStatus", "forecast").put("rid", "fixture");
        return new JSONObject().put("source", "darwin").put("lastUpdate", "2026-12-23T11:59:45Z").put("warming", false)
                .put("station", new JSONObject().put("crs", "PNE").put("name", "Penge East"))
                .put("departures", new JSONArray().put(row)
                        .put(new JSONObject(row.toString()).put("cancelled", true))
                        .put(new JSONObject(row.toString()).put("forecastStatus", "no_information")));
    }

    @Test public void exactStationAndFreshForecastBecomeNativeCountdown() throws Exception {
        JSONObject snapshot = DarwinWidgetData.snapshot(board(), station, now);
        assertEquals("Darwin", snapshot.getString("source"));
        assertEquals(now - 15000, snapshot.getLong("checkedAt"));
        var results = WidgetData.departures(snapshot.getJSONArray("arrivals"), Set.of(station.id), now);
        assertEquals(1, results.size());
        assertEquals("London Victoria", results.get(0).destination());
        assertEquals("1", results.get(0).platform());
        assertEquals(now + 360000, results.get(0).at());
    }

    @Test public void refusesFallbackAndWrongOrStaleBoard() throws Exception {
        assertThrows(TflClient.SourceException.class, () -> DarwinWidgetData.snapshot(board().put("source", "huxley"), station, now));
        assertThrows(TflClient.SourceException.class, () -> DarwinWidgetData.snapshot(board().put("warming", true), station, now));
        assertThrows(TflClient.SourceException.class, () -> DarwinWidgetData.snapshot(board().put("lastUpdate", "2026-12-23T11:58:00Z"), station, now));
        Station other = new Station("910GPENEW", "Penge West", 51.42, -0.05, "");
        assertThrows(TflClient.SourceException.class, () -> DarwinWidgetData.snapshot(board(), other, now));
    }

    @Test public void midnightRollsForwardAndAmbiguousClocksAreNotInvented() {
        assertEquals(Instant.parse("2026-12-24T00:05:00Z").toEpochMilli(),
                DarwinWidgetData.expectedAt("00:05", Instant.parse("2026-12-23T23:55:00Z").toEpochMilli()));
        assertEquals(0, DarwinWidgetData.expectedAt("01:05", Instant.parse("2026-10-25T00:00:00Z").toEpochMilli()));
        assertEquals(0, DarwinWidgetData.expectedAt("01:15", Instant.parse("2026-03-29T00:45:00Z").toEpochMilli()));
    }
}
