import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { UserRole } from '@prisma/client';
import { normalizePhone, phoneEmail } from '../common/utils/phone';
import { PrismaService } from '../prisma/prisma.service';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto/auth.dto';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: ConfigService,
  ) {}

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private sanitize(user: {
    passwordHash?: string;
    [key: string]: unknown;
  }) {
    const { passwordHash: _, ...rest } = user;
    return rest;
  }

  async register(dto: RegisterDto) {
    const phone = normalizePhone(dto.phone);
    const email = (dto.email || phoneEmail(phone)).toLowerCase();
    const exists = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { phone }] },
    });
    if (exists) {
      throw new ConflictException('Un compte existe déjà avec cet email ou téléphone');
    }
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        email,
        phone,
        passwordHash,
        role: UserRole.CUSTOMER,
        customerProfile: { create: {} },
      },
      include: { customerProfile: true, diagnostician: true },
    });
    const tokens = await this.issueTokens(user.id, user.email, user.role);
    return { user: this.sanitize(user), ...tokens };
  }

  private userSelect = {
    id: true,
    firstName: true,
    lastName: true,
    email: true,
    phone: true,
    role: true,
    isActive: true,
    passwordHash: true,
    customerProfile: { select: { id: true } },
    diagnostician: { select: { id: true, status: true } },
  } as const;

  async login(dto: LoginDto) {
    const phone = normalizePhone(dto.phone);
    const last9 = phone.replace(/\D/g, '').slice(-9);
    const user =
      (await this.prisma.user.findUnique({
        where: { phone },
        select: this.userSelect,
      })) ??
      (last9
        ? await this.prisma.user.findFirst({
            where: { phone: { endsWith: last9 } },
            select: this.userSelect,
          })
        : null);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Numéro ou mot de passe incorrect');
    }
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Numéro ou mot de passe incorrect');
    const tokens = await this.issueTokens(user.id, user.email, user.role);
    if (bcrypt.getRounds(user.passwordHash) > 10) {
      bcrypt.hash(dto.password, 10).then((passwordHash) =>
        this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } }).catch(() => undefined),
      );
    }
    return { user: this.sanitize(user), ...tokens };
  }

  async issueTokens(userId: string, email: string, role: UserRole) {
    const payload = { sub: userId, email, role };
    const refreshToken = randomBytes(48).toString('hex');
    const days = Number(this.config.get('JWT_REFRESH_DAYS', 14));
    const [accessToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.config.get('JWT_ACCESS_SECRET', 'dev-access-secret'),
        expiresIn: this.config.get<string>('JWT_ACCESS_TTL', '8h') as '8h',
      }),
      this.prisma.refreshToken.create({
        data: {
          userId,
          tokenHash: this.hashToken(refreshToken),
          expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
        },
      }),
    ]);
    return { accessToken, refreshToken };
  }

  async refresh(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findFirst({
      where: { tokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { user: true },
    });
    if (!stored || !stored.user.isActive) {
      throw new UnauthorizedException('Session expirée');
    }
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    return this.issueTokens(stored.user.id, stored.user.email, stored.user.role);
  }

  async logout(refreshToken?: string) {
    if (!refreshToken) return { success: true };
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: this.hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        customerProfile: { select: { id: true } },
        diagnostician: { select: { id: true, status: true } },
      },
    });
    if (!user || !user.isActive) throw new UnauthorizedException();
    return user;
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });
    if (!user) return { message: 'Si le compte existe, un lien a été généré.' };
    const token = randomBytes(32).toString('hex');
    await this.prisma.passwordReset.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(token),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    return {
      message: 'Si le compte existe, un lien a été généré.',
      ...(this.config.get('NODE_ENV') !== 'production' ? { devToken: token } : {}),
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = this.hashToken(dto.token);
    const reset = await this.prisma.passwordReset.findFirst({
      where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (!reset) throw new BadRequestException('Lien invalide ou expiré');
    const passwordHash = await bcrypt.hash(dto.password, 10);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: reset.userId },
        data: { passwordHash },
      }),
      this.prisma.passwordReset.update({
        where: { id: reset.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: reset.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { success: true };
  }
}
