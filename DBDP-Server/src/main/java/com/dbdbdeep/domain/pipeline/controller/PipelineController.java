package com.dbdbdeep.domain.pipeline.controller;

import com.dbdbdeep.domain.pipeline.dto.StageMeta;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 파이프라인 메타 정보. 프론트가 단계 목록을 하드코딩하지 않게 한다 */
@Tag(name = "Pipeline", description = "분석 파이프라인 메타 정보")
@RestController
@RequestMapping("/api/pipeline")
public class PipelineController {

    private static final List<StageMeta> STAGES = Arrays.stream(AnalysisStage.values())
            .sorted(Comparator.comparingInt(AnalysisStage::getSeq))
            .map(StageMeta::from)
            .toList();

    /** 단계 목록 */
    @Operation(summary = "분석 단계 목록",
            description = "seq 순서. 진행 화면의 단계 틀을 이 목록으로 그리고, SSE StageEvent의 seq·stage로 상태를 채운다. "
                    + "단계 상태값: STARTED · DONE · FAILED · SKIPPED")
    @GetMapping("/stages")
    public List<StageMeta> stages() {
        return STAGES;
    }
}
