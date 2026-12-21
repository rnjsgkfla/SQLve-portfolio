package com.dbdbdeep.domain.auth.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** 운영 직원 계정. 회원가입 없이 DB에 직접 넣는다 */
@Entity
@Table(name = "employee")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Employee {

    @Id
    private UUID id;

    /** 사번(로그인 ID) */
    @Column(name = "employee_no", nullable = false, length = 20, updatable = false)
    private String employeeNo;

    /** BCrypt 해시 */
    @Column(name = "password_hash", nullable = false, length = 100)
    private String passwordHash;

    @Column(nullable = false, length = 50)
    private String name;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private EmployeeRole role;

    @Column(nullable = false)
    private boolean enabled;

    /** 프로필 사진 URL. 없으면 null */
    @Column(name = "profile_image_url", length = 500)
    private String profileImageUrl;

    /** 외부 알림(메일) 받을 주소. 없으면 앱 알림만(#108) */
    @Column(length = 200)
    private String email;

    @Column(name = "created_at", nullable = false, updatable = false, insertable = false)
    private Instant createdAt;

    public static Employee create(String employeeNo, String passwordHash, String name, EmployeeRole role) {
        Employee e = new Employee();
        e.id = UUID.randomUUID();
        e.employeeNo = employeeNo;
        e.passwordHash = passwordHash;
        e.name = name;
        e.role = role;
        e.enabled = true;
        return e;
    }
}
