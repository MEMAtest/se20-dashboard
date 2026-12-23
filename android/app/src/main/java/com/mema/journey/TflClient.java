package com.mema.journey;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

final class TflClient {
    static final class SourceException extends Exception {
        final String code;
        SourceException(String code) { super(code); this.code = code; }
    }
    Object get(String path) throws Exception {
        return getUrl("https://api.tfl.gov.uk/" + path);
    }
    Object getDarwin(Station station) throws Exception {
        return getUrl("https://rail-89-167-95-173.sslip.io/api/board?direct=1&lat=" + station.lat + "&lon=" + station.lon);
    }
    private Object getUrl(String url) throws Exception {
        if (Thread.currentThread().isInterrupted()) throw new SourceException("CANCELLED");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(3500); c.setReadTimeout(3500); c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setRequestProperty("Accept", "application/json"); c.setRequestProperty("User-Agent", "Journey-Android/0.3");
        try {
            int status = c.getResponseCode();
            if (status != 200) throw new SourceException(status == 429 ? "RATE_LIMITED" : "SOURCE_UNAVAILABLE");
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] bytes = new byte[8192]; int n;
                while ((n = in.read(bytes)) != -1) {
                    if (out.size() + n > 524288) throw new SourceException("RESPONSE_TOO_LARGE");
                    if (Thread.currentThread().isInterrupted()) throw new SourceException("CANCELLED");
                    out.write(bytes, 0, n);
                }
                String body = out.toString(StandardCharsets.UTF_8.name());
                return body.trim().startsWith("[") ? new JSONArray(body) : new JSONObject(body);
            }
        } finally { c.disconnect(); }
    }
    List<Station> search(String query) throws Exception {
        if (query.trim().isEmpty() || query.length() > 80) throw new SourceException("INVALID_SEARCH");
        List<Station> matches=Station.searchResults((JSONObject) get("StopPoint/Search?query=" + WidgetData.encode(query) + "&modes=tube,overground,dlr,elizabeth-line,tram,national-rail,bus&maxResults=8"));
        List<Station> choices=new ArrayList<>(); int pairs=0;
        for(Station station:matches) {
            if(station.id.startsWith("490G")) {
                if(pairs++>=3) continue;
                JSONObject detail=(JSONObject)get("StopPoint/"+station.id); JSONArray children=detail.optJSONArray("children");
                if(children!=null) for(int i=0;i<children.length() && choices.size()<8;i++) {
                    JSONObject child=children.optJSONObject(i); if(child==null || !child.optString("stopType").equals("NaptanPublicBusCoachTram")) continue;
                    String indicator=child.optString("indicator",child.optString("stopLetter")); if(indicator.isEmpty()) continue;
                    choices.add(new Station(child.getString("id"),WidgetData.clean(child.optString("commonName")+" / "+indicator),child.getDouble("lat"),child.getDouble("lon"),""));
                }
            } else if(choices.size()<8) choices.add(station);
        }
        return choices;
    }
    static JSONObject resolveBoard(JSONObject detail,Station station) throws SourceException {
        if(station.id.equals(detail.optString("id"))) {
            if(detail.optString("stopType").equals("NaptanOnstreetBusCoachStopPair")) throw new SourceException("CHOOSE_BUS_DIRECTION");
            return detail;
        }
        JSONArray children=detail.optJSONArray("children");
        if(children!=null) for(int i=0;i<children.length();i++) { JSONObject child=children.optJSONObject(i); if(child!=null && station.id.equals(child.optString("id"))) return child; }
        throw new SourceException("STOP_IDENTITY_MISMATCH");
    }
    JSONObject snapshot(Station station) throws Exception {
        JSONObject detail = resolveBoard((JSONObject) get("StopPoint/" + station.id),station);
        boolean rail = station.id.startsWith("910G") && detail.optString("stopType").equals("NaptanRailStation");
        if (rail) {
            try { return DarwinWidgetData.snapshot((JSONObject) getDarwin(station), station, System.currentTimeMillis()); }
            catch (Exception e) {
                if (Thread.currentThread().isInterrupted()) throw new SourceException("CANCELLED");
            }
        }
        Set<String> ids = new LinkedHashSet<>(), lines = new LinkedHashSet<>();
        collect(detail, ids, lines, 0);
        if (ids.isEmpty()) throw new SourceException("NO_PREDICTION_BOARD");
        JSONArray arrivals = new JSONArray(); int failedBoards = 0, fetchedBoards = 0;
        for (String id : ids) {
            try {
                JSONArray board = (JSONArray) get("StopPoint/" + id + "/Arrivals"); fetchedBoards++;
                for (int i = 0; i < board.length() && arrivals.length() < 500; i++) arrivals.put(board.get(i));
            } catch (Exception e) { failedBoards++; }
        }
        if (fetchedBoards == 0) throw new SourceException(rail ? "DARWIN_BOARD_UNAVAILABLE" : "DEPARTURES_UNAVAILABLE");
        String alert = "TfL predictions; not all National Rail services";
        boolean statusVerified = false;
        if (!lines.isEmpty()) {
            try {
                JSONArray statuses = (JSONArray) get("Line/" + String.join(",", lines) + "/Status");
                Set<String> warnings = new LinkedHashSet<>();
                for (int i = 0; i < statuses.length(); i++) {
                    JSONObject line = statuses.getJSONObject(i); JSONArray values = line.optJSONArray("lineStatuses");
                    if (values != null) for (int j = 0; j < values.length(); j++) {
                        JSONObject value = values.getJSONObject(j);
                        if (value.optInt("statusSeverity", 0) != 10) warnings.add(WidgetData.clean(line.optString("name")) + ": " + WidgetData.clean(value.optString("statusSeverityDescription", "Check service")));
                    }
                }
                statusVerified = statuses.length() > 0;
                if (!warnings.isEmpty()) {
                    List<String> display = new ArrayList<>(warnings);
                    alert = String.join("; ", display.subList(0, Math.min(2, display.size()))) + (display.size() > 2 ? " (+" + (display.size() - 2) + " more; open Journey)" : "");
                }
            } catch (Exception e) { alert = "Service alerts unavailable; check before travel"; }
        }
        if (!statusVerified && alert.startsWith("TfL")) alert = "Service alerts unverified; TfL predictions only";
        if (failedBoards > 0) alert = "Partial departures: " + failedBoards + " board(s) unavailable. " + alert;
        if (rail) alert = "National Rail unavailable. " + alert;
        return new JSONObject().put("checkedAt", System.currentTimeMillis()).put("arrivals", arrivals).put("ids", new JSONArray(ids))
                .put("source", rail ? "TfL only" : "TfL").put("alert", alert).put("partial",rail || failedBoards>0).put("alertsVerified",statusVerified);
    }
    JSONObject journey(Station origin, Station destination) throws Exception {
        if (origin == null || destination == null) throw new SourceException("CHOOSE_STATIONS");
        return journey(origin.lat,origin.lon,destination);
    }
    JSONObject journey(double latitude,double longitude,Station destination) throws Exception {
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180 || destination==null) throw new SourceException("CHOOSE_STATIONS");
        String from = WidgetData.encode(latitude + "," + longitude), to = WidgetData.encode(destination.lat + "," + destination.lon);
        java.time.ZonedDateTime when = java.time.Instant.ofEpochMilli(System.currentTimeMillis() + 60_000).atZone(java.time.ZoneId.of("Europe/London"));
        String date = when.format(java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd")), time = when.format(java.time.format.DateTimeFormatter.ofPattern("HHmm"));
        JSONObject response = (JSONObject)get("Journey/JourneyResults/" + from + "/to/" + to + "?date=" + date + "&time=" + time + "&timeIs=Departing&journeyPreference=LeastTime&mode=tube,overground,dlr,elizabeth-line,tram,national-rail,bus,walking");
        return WidgetData.routeSnapshot(response, System.currentTimeMillis());
    }
    JSONObject lineStatus(String lineId) throws Exception {
        if (WidgetData.line(lineId) == null) throw new SourceException("CHOOSE_LINE");
        return WidgetData.lineSnapshot((JSONArray)get("Line/" + lineId + "/Status"), lineId, System.currentTimeMillis());
    }
    static void collect(JSONObject stop, Set<String> ids, Set<String> lines, int depth) {
        if (depth > 2) return;
        String id = stop.optString("id");
        String type = stop.optString("stopType");
        boolean board = type.matches("Naptan(?:MetroStation|RailStation)") || (depth == 0 && type.equals("NaptanPublicBusCoachTram"));
        if (id.matches("(?:940G|910G|490)[A-Za-z0-9]{1,70}") && board && ids.size() < 4) ids.add(id);
        JSONArray served = board ? stop.optJSONArray("lines") : null;
        if (served != null) for (int i = 0; i < served.length() && lines.size() < 8; i++) {
            JSONObject line = served.optJSONObject(i); String name = line == null ? "" : line.optString("id");
            if (name.matches("[a-z0-9-]{1,60}")) lines.add(name);
        }
        JSONArray children = stop.optJSONArray("children");
        if (children != null) for (int i = 0; i < children.length() && ids.size() < 4; i++) { JSONObject child = children.optJSONObject(i); if (child != null) collect(child, ids, lines, depth + 1); }
    }
}
