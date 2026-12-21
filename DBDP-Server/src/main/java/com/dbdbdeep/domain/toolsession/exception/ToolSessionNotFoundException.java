package com.dbdbdeep.domain.toolsession.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 없는 도구 세션(404) */
public class ToolSessionNotFoundException extends BusinessException {

    public ToolSessionNotFoundException() {
        super(HttpStatus.NOT_FOUND, "TOOL_SESSION_NOT_FOUND", "도구 세션을 찾을 수 없습니다.");
    }
}
