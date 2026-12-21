package com.dbdbdeep.global.health;

import com.dbdbdeep.domain.targetdb.config.TargetDbConfig;
import jakarta.annotation.PreDestroy;
import java.sql.Connection;
import java.sql.Statement;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

/**
 * 앱 DB와 대상 DB에 {@code SELECT 1}을 보내 연결 상태를 확인한다.
 *
 * <p>대상 DB의 쿼리 상한(5분)과 커넥션 대기 시간에 묶이지 않도록, 두 DB를 동시에 확인하고
 * {@link #TIMEOUT_SECONDS}초 안에 답이 없으면 DOWN으로 본다.
 */
@Slf4j
@Service
public class HealthService {

    static final int TIMEOUT_SECONDS = 3;

    private final DataSource appDataSource;
    private final DataSource targetDataSource;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    public HealthService(DataSource appDataSource,
                         @Qualifier(TargetDbConfig.DATA_SOURCE) DataSource targetDataSource) {
        this.appDataSource = appDataSource;
        this.targetDataSource = targetDataSource;
    }

    public HealthResponse check() {
        CompletableFuture<HealthStatus> app = ping("app-db", appDataSource);
        CompletableFuture<HealthStatus> target = ping("target-db", targetDataSource);
        return HealthResponse.of(app.join(), target.join());
    }

    private CompletableFuture<HealthStatus> ping(String name, DataSource dataSource) {
        return CompletableFuture.supplyAsync(() -> select1(name, dataSource), executor)
                .completeOnTimeout(HealthStatus.DOWN, TIMEOUT_SECONDS, TimeUnit.SECONDS);
    }

    private HealthStatus select1(String name, DataSource dataSource) {
        try (Connection connection = dataSource.getConnection();
             Statement statement = connection.createStatement()) {
            statement.setQueryTimeout(TIMEOUT_SECONDS);
            statement.execute("select 1");
            return HealthStatus.UP;
        } catch (Exception e) {
            // 예외 메시지에 접속 주소가 들어갈 수 있어 종류만 남긴다.
            log.warn("{} 연결 확인 실패: {}", name, e.getClass().getSimpleName());
            return HealthStatus.DOWN;
        }
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }
}
