import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { AuthProvidersResponse, AuthResponse, UserProfile } from '@travel-planner/shared';
import { isMessageCode, MessageCode } from '@travel-planner/shared';
import type { Request, Response } from 'express';
import { AuthRateLimitGuard } from './auth-rate-limit.guard.js';
import {
  clearOAuthStateCookie,
  clearRefreshCookie,
  readOAuthStateCookie,
  readRefreshCookie,
  setOAuthStateCookie,
  setRefreshCookie,
} from './auth.cookies.js';
import { AuthService } from './auth.service.js';
import type { AuthSession, AuthenticatedUser } from './auth.types.js';
import { GoogleOAuthService } from './google-oauth.service.js';
import { CurrentUser, JwtAuthGuard } from './jwt-auth.guard.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { ResendVerificationDto, VerifyEmailDto } from './dto/verify-email.dto.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly googleOAuthService: GoogleOAuthService,
  ) {}

  @Get('providers')
  providers(): AuthProvidersResponse {
    return { google: this.googleOAuthService.isConfigured() };
  }

  @Get('google')
  @UseGuards(AuthRateLimitGuard)
  google(@Res() response: Response): void {
    if (!this.googleOAuthService.isConfigured()) {
      response.redirect(
        HttpStatus.FOUND,
        this.googleOAuthService.buildFrontendRedirectUrl({
          ok: false,
          error: MessageCode.AUTH_GOOGLE_NOT_CONFIGURED,
        }),
      );
      return;
    }
    const { authorizeUrl, stateCookie } =
      this.googleOAuthService.createAuthorizationRequest();
    setOAuthStateCookie(response, stateCookie);
    response.redirect(HttpStatus.FOUND, authorizeUrl);
  }

  @Get('google/callback')
  @UseGuards(AuthRateLimitGuard)
  async googleCallback(
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    clearOAuthStateCookie(response);

    const redirectError = (error: MessageCode): void => {
      response.redirect(
        HttpStatus.FOUND,
        this.googleOAuthService.buildFrontendRedirectUrl({ ok: false, error }),
      );
    };

    if (!this.googleOAuthService.isConfigured()) {
      redirectError(MessageCode.AUTH_GOOGLE_NOT_CONFIGURED);
      return;
    }

    const errorParam = typeof query.error === 'string' ? query.error : undefined;
    const code = typeof query.code === 'string' ? query.code : undefined;
    const state = typeof query.state === 'string' ? query.state : undefined;

    if (errorParam === 'access_denied') {
      redirectError(MessageCode.AUTH_GOOGLE_CANCELLED);
      return;
    }
    if (errorParam) {
      redirectError(MessageCode.AUTH_GOOGLE_FAILED);
      return;
    }
    if (!code || !state) {
      redirectError(MessageCode.AUTH_GOOGLE_INVALID_STATE);
      return;
    }

    try {
      const { codeVerifier } = this.googleOAuthService.verifyStateCookie(
        readOAuthStateCookie(request),
        state,
      );
      const profile = await this.googleOAuthService.exchangeCodeForProfile(
        code,
        codeVerifier,
      );
      const session = await this.authService.loginWithGoogle(
        profile,
        request.get('user-agent') ?? null,
      );
      setRefreshCookie(response, session.refreshToken, true, session.refreshExpiresAt);
      response.redirect(
        HttpStatus.FOUND,
        this.googleOAuthService.buildFrontendRedirectUrl({ ok: true }),
      );
    } catch (error: unknown) {
      redirectError(extractMessageCode(error));
    }
  }

  @Post('register')
  @UseGuards(AuthRateLimitGuard)
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const session = await this.authService.register(dto, {
      rememberMe: dto.rememberMe === true,
      userAgent: request.get('user-agent') ?? null,
    });
    return applySession(response, session);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthRateLimitGuard)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const session = await this.authService.login(dto, {
      rememberMe: dto.rememberMe === true,
      userAgent: request.get('user-agent') ?? null,
    });
    return applySession(response, session);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthRateLimitGuard)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const session = await this.authService.refresh(
      readRefreshCookie(request),
      request.get('user-agent') ?? null,
    );
    return applySession(response, session);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logout(readRefreshCookie(request));
    clearRefreshCookie(response);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logoutAll(user);
    clearRefreshCookie(response);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthenticatedUser): Promise<UserProfile> {
    return this.authService.me(user);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserProfile> {
    return this.authService.updateProfile(user, dto);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() request: Request,
  ): Promise<void> {
    await this.authService.changePassword(user, dto, readRefreshCookie(request));
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AuthRateLimitGuard)
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<void> {
    await this.authService.forgotPassword(dto);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AuthRateLimitGuard)
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.authService.resetPassword(dto);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AuthRateLimitGuard)
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<void> {
    await this.authService.verifyEmail(dto);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  async resendVerification(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ResendVerificationDto,
  ): Promise<void> {
    await this.authService.resendVerification(user, dto);
  }
}


/** Sets the refresh cookie and strips server-only fields from the body. */
function applySession(response: Response, session: AuthSession): AuthResponse {
  setRefreshCookie(
    response,
    session.refreshToken,
    session.rememberMe,
    session.refreshExpiresAt,
  );
  return {
    accessToken: session.accessToken,
    expiresIn: session.expiresIn,
    user: session.user,
  };
}

/** Extracts a known {@link MessageCode} from a caught error, never leaking details. */
function extractMessageCode(error: unknown): MessageCode {
  if (error instanceof HttpException) {
    if (typeof error.message === 'string' && isMessageCode(error.message)) {
      return error.message;
    }
    const response = error.getResponse();
    if (typeof response === 'object' && response !== null) {
      const message = (response as { message?: unknown }).message;
      if (typeof message === 'string' && isMessageCode(message)) {
        return message;
      }
    }
  }
  return MessageCode.AUTH_GOOGLE_FAILED;
}
