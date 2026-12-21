package com.dbdbdeep.domain.auth.controller;

import com.dbdbdeep.domain.auth.dto.LoginRequest;
import com.dbdbdeep.domain.auth.dto.MeResponse;
import com.dbdbdeep.domain.auth.exception.InvalidCredentialsException;
import com.dbdbdeep.domain.auth.repository.EmployeeRepository;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import java.security.Principal;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.context.SecurityContextHolderStrategy;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 사번·비밀번호 로그인. 성공하면 세션 쿠키(SESSION)가 내려가고 이후 요청은 쿠키로 인증된다 */
@Slf4j
@Tag(name = "Auth", description = "로그인 (회원가입 없음)")
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthenticationManager authenticationManager;
    private final EmployeeRepository employees;
    private final SecurityContextRepository contextRepository = new HttpSessionSecurityContextRepository();
    private final SecurityContextHolderStrategy holder = SecurityContextHolder.getContextHolderStrategy();

    public AuthController(AuthenticationManager authenticationManager, EmployeeRepository employees) {
        this.authenticationManager = authenticationManager;
        this.employees = employees;
    }

    @Operation(summary = "로그인", description = "성공하면 세션 쿠키 SESSION이 설정된다. 프론트는 credentials: 'include'로 보낸다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "로그인 성공"),
            @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER"),
            @ApiResponse(responseCode = "401", description = "INVALID_CREDENTIALS")})
    @PostMapping("/login")
    public MeResponse login(@Valid @RequestBody LoginRequest body, HttpServletRequest request,
                            HttpServletResponse response) {
        Authentication auth;
        try {
            auth = authenticationManager.authenticate(
                    UsernamePasswordAuthenticationToken.unauthenticated(body.employeeNo(), body.password()));
        } catch (AuthenticationException e) {
            log.info("로그인 실패: employeeNo={}", body.employeeNo());
            throw new InvalidCredentialsException();
        }
        // 세션 고정 공격 방지: 로그인 전 세션 id를 버린다
        if (request.getSession(false) != null) {
            request.changeSessionId();
        }
        SecurityContext context = holder.createEmptyContext();
        context.setAuthentication(auth);
        holder.setContext(context);
        contextRepository.saveContext(context, request, response);
        log.info("로그인: employeeNo={}", auth.getName());
        return me(auth);
    }

    @Operation(summary = "로그아웃", description = "세션을 지운다")
    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(HttpServletRequest request, HttpServletResponse response, Authentication auth) {
        new SecurityContextLogoutHandler().logout(request, response, auth);
    }

    @Operation(summary = "내 정보", description = "로그인하지 않았으면 401 UNAUTHORIZED")
    @GetMapping("/me")
    public MeResponse me(Principal principal) {
        return employees.findByEmployeeNo(principal.getName()).map(MeResponse::from)
                .orElseThrow(InvalidCredentialsException::new);
    }
}
