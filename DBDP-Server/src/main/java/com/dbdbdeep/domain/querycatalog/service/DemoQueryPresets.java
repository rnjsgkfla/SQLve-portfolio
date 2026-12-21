package com.dbdbdeep.domain.querycatalog.service;

import com.dbdbdeep.domain.connection.event.ConnectionSavedEvent;
import java.util.List;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 시연 쿼리 폴더·이름(service_query_preset, #233)을 연결이 그 DB(tpcds)인 서비스에 넣는다.
 * V37은 배포 때 한 번만 돌아서, 나중에 등록한 서비스는 시연 쿼리가 미분류로 보였다.
 * 연결을 등록·수정할 때마다 넣고, 사람이 폴더를 준 줄은 바꾸지 않는다
 */
@Slf4j
@Component
public class DemoQueryPresets {

    private final JdbcTemplate appDb;

    public DemoQueryPresets(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    @TransactionalEventListener(fallbackExecution = true)
    public void onSaved(ConnectionSavedEvent event) {
        try {
            apply(event.connectionIds());
        } catch (RuntimeException e) {
            log.warn("시연 쿼리 폴더를 넣지 못함: connectionIds={}", event.connectionIds(), e);
        }
    }

    /** 이 연결들이 속한 서비스에 넣는다. 넣거나 고친 줄 수 */
    public int apply(List<UUID> connectionIds) {
        if (connectionIds.isEmpty()) {
            return 0;
        }
        return appDb.update(con -> {
            var ps = con.prepareStatement("""
                    insert into service_query (service_id, fingerprint, name, sql, folder)
                    select distinct c.service_id, p.fingerprint, p.name, p.sql, p.folder
                      from db_connection c join service_query_preset p on p.database_name = c.database_name
                     where c.id = any(?) and c.service_id is not null
                    on conflict (service_id, fingerprint) do update
                       set name = excluded.name, folder = excluded.folder, sql = coalesce(service_query.sql, excluded.sql)
                     where service_query.folder is null""");
            ps.setArray(1, con.createArrayOf("uuid", connectionIds.toArray()));
            return ps;
        });
    }
}
