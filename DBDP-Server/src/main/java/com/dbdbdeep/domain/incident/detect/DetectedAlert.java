package com.dbdbdeep.domain.incident.detect;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 감지 결과 → Monitoring 요청의 alert(source=alertmanager, DBDP-Agent api-spec 3.1).
 * Alertmanager는 배포하지 않았으므로 백엔드가 같은 형식의 경보 원소를 만든다. 한 대상의 걸린 규칙을 한 요청에 묶는다.
 * summary에는 관측 사실만 쓰고 description·runbook은 넣지 않는다(3.1.3).
 */
public final class DetectedAlert {

    /** Alertmanager가 firing 경보에 쓰는 endsAt */
    static final String NOT_ENDED = "0001-01-01T00:00:00Z";

    private DetectedAlert() {
    }

    /**
     * @param instance      대상 DB 서버(host:port). labels.instance
     * @param database      대상 DB 이름. 모르면 null
     * @param prometheusUrl generatorURL의 앞부분. 비면 generatorURL을 비운다
     */
    public static ObjectNode build(JsonMapper json, List<Firing> firings, String instance, String database,
                                   Instant startsAt, Instant receivedAt, String prometheusUrl) {
        ObjectNode alert = json.createObjectNode();
        alert.put("source", "alertmanager");
        alert.put("received_at", receivedAt.toString());
        ArrayNode alerts = alert.putArray("alertmanager_alerts");
        for (Firing f : firings) {
            ObjectNode a = alerts.addObject();
            a.put("status", "firing");
            ObjectNode labels = a.putObject("labels");
            labels.put("alertname", f.rule().alertName());
            labels.put("severity", f.severity());
            labels.put("instance", instance);
            if (database != null) {
                labels.put("datname", database);
            }
            labels.put("service", "dbdp-backend-detector");
            ObjectNode annotations = a.putObject("annotations");
            annotations.put("summary", f.summary());
            annotations.put("value", f.value());
            a.put("startsAt", startsAt.toString());
            a.put("endsAt", NOT_ENDED);
            a.put("generatorURL", f.expr() == null || prometheusUrl == null || prometheusUrl.isBlank() ? ""
                    : stripSlash(prometheusUrl) + "/graph?g0.expr=" + URLEncoder.encode(f.expr(), StandardCharsets.UTF_8));
            a.put("fingerprint", fingerprint(f.rule().alertName() + "|" + instance));
        }
        return alert;
    }

    private static String stripSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }

    static String fingerprint(String key) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 8);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
