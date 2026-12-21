package com.dbdbdeep.domain.targetdb.service;

/** SQL 토큰. WORD의 text는 소문자로 바꿔 둔다. start·end는 원문 위치(end 미포함), 모르면 -1 */
record SqlToken(Type type, String text, int start, int end) {

    SqlToken(Type type, String text) {
        this(type, text, -1, -1);
    }

    SqlToken at(int start, int end) {
        return new SqlToken(type, text, start, end);
    }

    enum Type {
        /** 키워드나 따옴표 없는 식별자. */
        WORD,
        /** "..." 식별자. 키워드 검사에서 제외한다. */
        QUOTED_IDENTIFIER,
        /** '...', E'...', $$...$$ 문자열. 키워드 검사에서 제외한다. */
        STRING,
        NUMBER,
        /** $1 같은 위치 파라미터. */
        POSITIONAL_PARAMETER,
        /** ? 파라미터. */
        QUESTION_MARK,
        SEMICOLON,
        /** 그 밖의 기호 한 글자. */
        SYMBOL
    }

    /** 특정 단어(소문자) 여부 */
    boolean isWord(String word) {
        return type == Type.WORD && text.equals(word);
    }

    /** 특정 기호 여부 */
    boolean isSymbol(String symbol) {
        return type == Type.SYMBOL && text.equals(symbol);
    }
}
