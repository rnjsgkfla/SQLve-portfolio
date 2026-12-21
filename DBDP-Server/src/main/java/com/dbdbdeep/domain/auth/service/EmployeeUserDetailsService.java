package com.dbdbdeep.domain.auth.service;

import com.dbdbdeep.domain.auth.entity.Employee;
import com.dbdbdeep.domain.auth.repository.EmployeeRepository;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 사번으로 직원 계정을 읽는다. 세션에는 사번만 남는다 */
@Service
public class EmployeeUserDetailsService implements UserDetailsService {

    private final EmployeeRepository employees;

    public EmployeeUserDetailsService(EmployeeRepository employees) {
        this.employees = employees;
    }

    @Override
    @Transactional(readOnly = true)
    public UserDetails loadUserByUsername(String employeeNo) {
        Employee e = employees.findByEmployeeNo(employeeNo)
                .orElseThrow(() -> new UsernameNotFoundException("없는 사번"));
        return User.withUsername(e.getEmployeeNo())
                .password(e.getPasswordHash())
                .roles(e.getRole().name())
                .disabled(!e.isEnabled())
                .build();
    }
}
