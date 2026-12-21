package com.dbdbdeep.domain.dbservice.repository;

import com.dbdbdeep.domain.dbservice.entity.DbService;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DbServiceRepository extends JpaRepository<DbService, UUID> {

    boolean existsByName(String name);
}
