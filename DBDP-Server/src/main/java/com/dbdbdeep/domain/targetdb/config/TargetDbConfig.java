package com.dbdbdeep.domain.targetdb.config;

import com.zaxxer.hikari.HikariDataSource;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * 대상 DB 전용 빈 설정.
 *
 * <p>모든 빈을 defaultCandidate=false로 등록해 앱 DB의 자동 설정(JPA, Flyway)을 유지한다.
 * 대상 DB 빈은 {@code @Qualifier}로 지정했을 때만 주입된다.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(TargetDbProperties.class)
public class TargetDbConfig {

    public static final String DATA_SOURCE = "targetDataSource";
    public static final String JDBC_TEMPLATE = "targetJdbcTemplate";
    public static final String TRANSACTION_MANAGER = "targetTransactionManager";

    @Bean(name = DATA_SOURCE, defaultCandidate = false, destroyMethod = "close")
    public HikariDataSource targetDataSource(TargetDbProperties properties) {
        HikariDataSource dataSource = new HikariDataSource();
        dataSource.setPoolName("target-db");
        dataSource.setJdbcUrl(properties.url());
        dataSource.setUsername(properties.username());
        dataSource.setPassword(properties.password());
        dataSource.setMaximumPoolSize(properties.maximumPoolSize());
        return dataSource;
    }

    @Bean(name = JDBC_TEMPLATE, defaultCandidate = false)
    public JdbcTemplate targetJdbcTemplate(@Qualifier(DATA_SOURCE) DataSource dataSource) {
        return new JdbcTemplate(dataSource);
    }

    @Bean(name = TRANSACTION_MANAGER, defaultCandidate = false)
    public PlatformTransactionManager targetTransactionManager(@Qualifier(DATA_SOURCE) DataSource dataSource) {
        return new DataSourceTransactionManager(dataSource);
    }
}
