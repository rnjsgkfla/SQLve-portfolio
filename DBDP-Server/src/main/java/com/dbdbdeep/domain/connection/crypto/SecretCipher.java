package com.dbdbdeep.domain.connection.crypto;

import com.dbdbdeep.domain.connection.config.ConnectionProperties;
import com.dbdbdeep.domain.connection.exception.MasterKeyMissingException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 대상 DB 비밀번호 암호화(AES-256-GCM).
 *
 * <p>저장 형식은 {@code v1:} + base64(IV 12byte + 암호문·인증 태그). 저장할 때마다 새 IV를 쓴다.
 * 접두어는 나중에 키를 교체할 때 형식을 구분하기 위한 것이다.
 *
 * <p>마스터 키가 비어 있으면 앱은 뜨고 이 기능만 503으로 막는다. 키 형식이 틀리면 설정 실수이므로 시작에 실패한다.
 */
@Slf4j
@Component
public class SecretCipher {

    private static final String PREFIX = "v1:";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int KEY_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private final SecretKey key;
    private final SecureRandom random = new SecureRandom();

    /** 설정의 마스터 키로 생성 */
    @Autowired
    public SecretCipher(ConnectionProperties properties) {
        this(properties.masterKey());
    }

    /** base64 마스터 키로 생성(비어 있으면 비활성) */
    public SecretCipher(String base64Key) {
        if (base64Key == null || base64Key.isBlank()) {
            this.key = null;
            log.warn("DBDP_MASTER_KEY가 없어 DB 연결 등록 기능을 사용할 수 없습니다.");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(base64Key.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("DBDP_MASTER_KEY는 base64 형식이어야 합니다. (openssl rand -base64 32)");
        }
        if (bytes.length != KEY_BYTES) {
            throw new IllegalStateException("DBDP_MASTER_KEY는 32byte여야 합니다. (openssl rand -base64 32)");
        }
        this.key = new SecretKeySpec(bytes, "AES");
    }

    /** 마스터 키가 설정되어 있는지 */
    public boolean available() {
        return key != null;
    }

    /** 평문 → 저장 형식 */
    public String encrypt(String plain) {
        SecretKey k = requireKey();
        byte[] iv = new byte[IV_BYTES];
        random.nextBytes(iv);
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, k, new GCMParameterSpec(TAG_BITS, iv));
            byte[] encrypted = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            ByteBuffer out = ByteBuffer.allocate(IV_BYTES + encrypted.length).put(iv).put(encrypted);
            return PREFIX + Base64.getEncoder().encodeToString(out.array());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("비밀번호 암호화에 실패했습니다.", e);
        }
    }

    /** 저장 형식 → 평문. 키가 다르거나 값이 변조되면 실패 */
    public String decrypt(String stored) {
        SecretKey k = requireKey();
        if (stored == null || !stored.startsWith(PREFIX)) {
            throw new IllegalStateException("알 수 없는 암호문 형식입니다.");
        }
        try {
            byte[] all = Base64.getDecoder().decode(stored.substring(PREFIX.length()));
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(TAG_BITS, all, 0, IV_BYTES));
            byte[] plain = cipher.doFinal(all, IV_BYTES, all.length - IV_BYTES);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            // 원인 메시지에 값이 섞이지 않도록 감싸지 않는다
            throw new IllegalStateException("비밀번호를 복호화하지 못했습니다. 마스터 키가 바뀌었을 수 있습니다.");
        }
    }

    private SecretKey requireKey() {
        if (key == null) {
            throw new MasterKeyMissingException();
        }
        return key;
    }
}
