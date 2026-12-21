package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.auth.entity.Employee;

/** 보고서 화면의 사람(요청자·결정자) */
public record ReportPerson(String name, String role, String employeeNo) {

    /** 자동 감지 장애(Incident.SYSTEM)가 요청한 보고서의 요청자 */
    public static final ReportPerson SYSTEM = new ReportPerson("자동 감지", "SYSTEM", "system");

    /** 직원 정보가 없으면(삭제 등) 사번만. 자동 감지 장애(`system`)는 SYSTEM(#156) */
    public static ReportPerson of(String employeeNo, Employee e) {
        if (employeeNo == null) {
            return null;
        }
        if (e == null && SYSTEM.employeeNo().equals(employeeNo)) {
            return SYSTEM;
        }
        return e == null ? new ReportPerson(null, null, employeeNo) : new ReportPerson(e.getName(), e.getRole().name(), employeeNo);
    }
}
