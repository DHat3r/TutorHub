import {
  Controller,
  Post,
  Body,
  UnauthorizedException,
  Res,
  HttpStatus,
  HttpException,
  Get,
  Req,
  UseGuards, 
  HttpCode, 
} from '@nestjs/common';
import { Response, Request } from 'express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto, Role } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AuthGuard } from '@nestjs/passport';
import { JwtAuthGuard } from './jwt-auth.guard';
import { GetUser } from './get-user.decorator';
import { GoogleEnabledGuard } from './google-enabled.guard';

import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { Public } from './public.decorator';
import { ResetPasswordDto } from './dto/reset-password.dto'

import { Query } from '@nestjs/common';


const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  sameSite: 'lax' as const,
  maxAge: 24 * 60 * 60 * 1000, // 1 día
};

// Topes por IP. El login además bloquea la cuenta tras 5 fallos (AuthService).
const LOGIN_LIMIT = { default: { limit: 10, ttl: 60_000 } };
const MAIL_LIMIT = { default: { limit: 3, ttl: 10 * 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle(LOGIN_LIMIT)
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(dto);
    if (result?.access_token && typeof result.access_token === 'string') {
      res.cookie('access_token', result.access_token, cookieOptions);
      return result;
    }
    throw new Error('Error durante el registro');
  }

  @UseGuards(ThrottlerGuard)
  @Throttle(LOGIN_LIMIT)
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto);
    if (!result || typeof result.access_token !== 'string') {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    res.cookie('access_token', result.access_token, cookieOptions);
    return result;
  }

  @Post('logout')
  async logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('access_token', cookieOptions);
    return { message: 'Logout exitoso' };
  }

// este es para solicitar el correo
  @UseGuards(ThrottlerGuard)
  @Throttle(MAIL_LIMIT)
  @Post('forgot-password')
  @Public()
  @HttpCode(200)
  async forgotPassword(@Body() body: ForgotPasswordDto) {
    try {
      await this.authService.forgotPassword(body.email);
    } catch (err) {
      throw new HttpException('Error al enviar el correo', 500);
    }
  }

//este para resetear la contraseña
@UseGuards(ThrottlerGuard)
@Throttle(LOGIN_LIMIT)
@Post('reset-password')
@Public()
async resetPassword(@Body() body: ResetPasswordDto) {
  try {
    await this.authService.resetPassword(body.token, body.password);
  } catch (err) {
    throw new HttpException(err.message || 'Error al restablecer la contraseña', 400);
  }
}


  @Get('google')
  @UseGuards(GoogleEnabledGuard, AuthGuard('google'))
  async googleAuth() {
    // Redirección a Google
  }

  @Get('google/redirect')
  @UseGuards(GoogleEnabledGuard, AuthGuard('google'))
  async googleRedirect(
    @Req() req: Request & { user?: any },
    @Res() res: Response,
  ) {
    if (!req.user) {
      throw new UnauthorizedException('Usuario de Google no disponible');
    }

    const { token, isNewUser, user } = await this.authService.loginWithGoogle(req.user);

    if (!token || typeof token !== 'string') {
      throw new Error('Fallo al generar el token de Google');
    }

    res.cookie('access_token', token, cookieOptions);

    let redirectTo = `${process.env.FRONTEND_URL}/dashboard`;
    if (isNewUser) {
      redirectTo = `${process.env.FRONTEND_URL}/onboarding/select-role`;
    } else if (user.role === Role.STUDENT) {
      redirectTo = `${process.env.FRONTEND_URL}/dashboard/student`;
    } else if (user.role === Role.TUTOR) {
      redirectTo = `${process.env.FRONTEND_URL}/dashboard/tutor`;
    }

    res.redirect(redirectTo);
  }



  // Antes recibía el userId en el body sin exigir sesión: cualquiera podía cambiar el rol de otro usuario.
  // Ahora el usuario sale del JWT y solo puede cambiar su propio rol.
  @UseGuards(JwtAuthGuard)
  @Post('assign-role')
  async assignRole(
    @GetUser() user: { id: number },
    @Body('role') role: Role,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (role !== Role.STUDENT && role !== Role.TUTOR) {
      throw new HttpException(
        'Rol inválido. Solo se permite STUDENT o TUTOR.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const token = await this.authService.assignRole(user.id, role);
    res.cookie('access_token', token, cookieOptions);

    const redirectTo =
      role === Role.STUDENT
        ? `${process.env.FRONTEND_URL}/onboarding/student`
        : `${process.env.FRONTEND_URL}/onboarding/tutor`;

    return { message: 'Rol asignado', redirectTo };
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  getMe(@GetUser() user: any) {
    const { password, ...safeUser } = user;
    return safeUser;
  }

  @Get('verify')
  async verifyEmail(@Query('token') token: string) {
    try {
      await this.authService.verifyEmailToken(token);
      return { message: 'Correo verificado con éxito.' };
    } catch (error) {
      throw new UnauthorizedException('Token inválido o expirado.');
    }
  }

  @UseGuards(ThrottlerGuard)
  @Throttle(MAIL_LIMIT)
  @Post('resend-verification')
  async resendVerificationEmail(@Body() { email }: ForgotPasswordDto) {
    await this.authService.resendVerificationEmail(email);
    return { message: 'Se ha reenviado un nuevo enlace de verificación.' };
  }
}
