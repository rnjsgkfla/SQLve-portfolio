package com.dbdbdeep.domain.rewrite.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 사례 검색·스키마 조회 오류. 메시지에 요청 벡터·SQL·DB 오류 원문을 넣지 않는다 */
public class RewriteKnowledgeException extends BusinessException {

    private RewriteKnowledgeException(HttpStatus status, String code, String message) {
        super(status, code, message);
    }

    public static RewriteKnowledgeException invalid(String message) {
        return new RewriteKnowledgeException(HttpStatus.UNPROCESSABLE_CONTENT, "INVALID_REWRITE_REQUEST", message);
    }

    public static RewriteKnowledgeException caseStoreUnavailable() {
        return new RewriteKnowledgeException(HttpStatus.SERVICE_UNAVAILABLE, "CASE_STORE_UNAVAILABLE",
                "사례 저장소를 조회하지 못했습니다(pgvector 확장과 case_store 스키마를 확인하세요).");
    }

    public static RewriteKnowledgeException schemaNotFound() {
        return new RewriteKnowledgeException(HttpStatus.NOT_FOUND, "SCHEMA_NOT_FOUND",
                "대상 DB의 수집된 스키마가 없습니다.");
    }

    public static RewriteKnowledgeException schemaRevisionChanged() {
        return new RewriteKnowledgeException(HttpStatus.CONFLICT, "SCHEMA_REVISION_CHANGED",
                "스키마 조회 이후 리비전이 변경되었습니다.");
    }
}
