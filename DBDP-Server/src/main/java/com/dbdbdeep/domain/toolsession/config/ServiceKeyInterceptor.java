package com.dbdbdeep.domain.toolsession.config;

import com.dbdbdeep.domain.toolsession.exception.InternalApiDisabledException;
import com.dbdbdeep.domain.toolsession.exception.InvalidServiceKeyException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * 내부 API는 X-Service-Key가 맞을 때만 연다. 경로마다 다른 키를 쓴다(ToolSessionConfig).
 * Ingress는 /api만 넘기므로 이 경로는 클러스터 밖에서 닿지 않는다. 키는 클러스터 안의 다른 서비스를 구분하는 두 번째 관문이다.
 */
public class ServiceKeyInterceptor implements HandlerInterceptor {

    public static final String HEADER = "X-Service-Key";

    private final byte[] serviceKey;
    private final String property;
    private final String header;

    /** 설정의 키와 그 설정 이름(비어 있으면 이 경로를 닫는다) */
    public ServiceKeyInterceptor(String serviceKey, String property) {
        this(serviceKey, property, HEADER);
    }

    /** 호출하는 쪽이 다른 헤더 이름으로 키를 보낼 때(예: Rewrite 에이전트의 X-API-Key) */
    public ServiceKeyInterceptor(String serviceKey, String property, String header) {
        this.serviceKey = serviceKey == null ? new byte[0] : serviceKey.getBytes(StandardCharsets.UTF_8);
        this.property = property;
        this.header = header;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (serviceKey.length == 0) {
            throw new InternalApiDisabledException(property);
        }
        String given = request.getHeader(header);
        // 길이가 달라도 비교 시간이 같도록 MessageDigest.isEqual을 쓴다
        if (given == null || !MessageDigest.isEqual(serviceKey, given.getBytes(StandardCharsets.UTF_8))) {
            throw new InvalidServiceKeyException();
        }
        return true;
    }
}
