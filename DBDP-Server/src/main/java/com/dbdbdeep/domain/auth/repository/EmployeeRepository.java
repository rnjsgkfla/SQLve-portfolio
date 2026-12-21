package com.dbdbdeep.domain.auth.repository;

import com.dbdbdeep.domain.auth.entity.Employee;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface EmployeeRepository extends JpaRepository<Employee, UUID> {

    Optional<Employee> findByEmployeeNo(String employeeNo);
}
