package com.dbdbdeep.domain.report.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** Rewrite is optional at startup; an unavailable service is recorded in the report input. */
@ConfigurationProperties("rewrite")
public record RewriteProperties(String baseUrl, String apiKey, @DefaultValue("120s") Duration timeout) {
    public boolean enabled() {
        return baseUrl != null && !baseUrl.isBlank();
    }
}
