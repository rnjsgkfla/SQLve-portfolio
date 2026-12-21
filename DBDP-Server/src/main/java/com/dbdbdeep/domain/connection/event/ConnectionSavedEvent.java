package com.dbdbdeep.domain.connection.event;

import java.util.List;
import java.util.UUID;

/** 연결을 등록하거나 접속 정보를 바꿈(#200). 커밋 뒤 스키마를 자동 수집한다 */
public record ConnectionSavedEvent(List<UUID> connectionIds) {
}
