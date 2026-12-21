package com.dbdbdeep.domain.report.client;

import com.dbdbdeep.domain.report.config.RewriteProperties;
import java.time.Duration;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

/** Synchronous, single-attempt call: retries must not regenerate a candidate silently. */
@Component
public class RewriteClient {
    private final RestClient client;
    private final Duration timeout;

    public RewriteClient(RewriteProperties properties) {
        timeout = properties.timeout();
        if (!properties.enabled()) {
            client = null;
            return;
        }
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(properties.timeout());
        var builder = RestClient.builder().baseUrl(properties.baseUrl()).requestFactory(factory);
        if (properties.apiKey() != null && !properties.apiKey().isBlank()) {
            builder.defaultHeader("X-API-Key", properties.apiKey());
        }
        client = builder.build();
    }

    public Duration timeout() {
        return timeout;
    }

    public JsonNode rewrite(JsonNode request) {
        return rewrite(request, null);
    }

    /** toolSession: a backend-issued MCP rewrite session token (DBDP-MCP#29), or null to call without one */
    public JsonNode rewrite(JsonNode request, String toolSession) {
        if (client == null) {
            throw new IllegalStateException("Rewrite service is not configured (REWRITE_BASE_URL).");
        }
        var call = client.post().uri("/v1/rewrites").contentType(MediaType.APPLICATION_JSON);
        if (toolSession != null) {
            call = call.header(TOOL_SESSION_HEADER, toolSession);
        }
        return call.body(request).retrieve().body(JsonNode.class);
    }

    public String verifiedShadow(JsonNode body, String token) {
        JsonNode result = client.post().uri("/v1/verified-shadow").contentType(MediaType.APPLICATION_JSON)
                .header(TOOL_SESSION_HEADER, token).body(body).retrieve().body(JsonNode.class);
        return result == null ? "unavailable" : result.path("status").asString();
    }

    public static final String TOOL_SESSION_HEADER = "X-Tool-Session";
}
