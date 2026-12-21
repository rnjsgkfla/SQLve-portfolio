package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.global.sql.SqlMasker;
import java.util.Locale;

/** 화면 문구 */
final class DashboardFormat {

    private static final int QUERY_LENGTH = 80;

    private DashboardFormat() {
    }

    /** 18.9 s, 52 s, 9m 12s, 2h 05m */
    static String duration(double seconds) {
        double s = Math.max(0, seconds);
        if (s < 20) {
            return String.format(Locale.ROOT, "%.1f s", s);
        }
        long total = Math.round(s);
        if (total < 60) {
            return total + " s";
        }
        if (total < 3600) {
            return String.format(Locale.ROOT, "%dm %02ds", total / 60, total % 60);
        }
        return String.format(Locale.ROOT, "%dh %02dm", total / 3600, total % 3600 / 60);
    }

    /** 화면에 보여 줄 SQL의 상수를 가린다(설계 문서 6장, #69). 공통 규칙(SqlMasker)을 쓴다 */
    static String mask(String sql) {
        return sql == null ? "" : SqlMasker.sql(sql);
    }

    /** 한 줄로 줄인 앞부분 */
    static String oneLine(String sql) {
        String text = sql == null ? "" : sql.strip().replaceAll("\\s+", " ");
        return text.length() <= QUERY_LENGTH ? text : text.substring(0, QUERY_LENGTH) + "…";
    }
}
