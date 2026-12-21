package com.dbdbdeep.domain.connection.repository;

import com.dbdbdeep.domain.connection.entity.DbConnection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface DbConnectionRepository extends JpaRepository<DbConnection, UUID> {

    List<DbConnection> findAllByOrderByNameAsc();

    boolean existsByName(String name);

    List<DbConnection> findAllByDbKey(String dbKey);

    boolean existsByNameAndIdNot(String name, UUID id);

    boolean existsByServiceId(UUID serviceId);

    List<DbConnection> findAllByServiceId(UUID serviceId);

    java.util.Optional<DbConnection> findByServiceIdAndEnvironment(UUID serviceId,
            com.dbdbdeep.domain.connection.entity.DbEnvironment environment);

    /** 같은 DB(host 대소문자 무시·port·DB 이름)를 가리키는 운영 연결(#212) */
    @Query("""
            select c from DbConnection c
            where lower(c.host) = lower(:host) and c.port = :port and c.databaseName = :database
              and c.environment = com.dbdbdeep.domain.connection.entity.DbEnvironment.PRODUCTION""")
    List<DbConnection> findProductionTo(@Param("host") String host, @Param("port") int port,
                                        @Param("database") String database);
}
