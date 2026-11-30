import {
  BadGatewayException, BadRequestException, Body, Controller, Get, Header,
  Headers, HttpCode, Post, UnauthorizedException,
} from '@nestjs/common';
import { Id } from '@safetech/safekey-agent-sdk';
import { CommandBus, LinkAgentCommand, QueryBus, ReadAgentStatusQuery } from '@safetech/safekey-agent-sdk/nestjs';
import { ApiController } from './api.controller.js';
import { AgentFiles } from './agent-files.js';

@Controller()
export class MainController extends ApiController {
  constructor(commands: CommandBus, queries: QueryBus, private readonly files: AgentFiles) {
    super(commands, queries);
  }

  @Get('health')
  health() {
    return { alive: true };
  }

  @Get('status')
  @Header('Cache-Control', 'no-store')
  status() {
    return this.ask(new ReadAgentStatusQuery());
  }

  @Post('link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async link(@Headers('authorization') authorization: string | undefined, @Body() input: unknown) {
    if (!await this.files.isOperator(authorization)) throw new UnauthorizedException();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException();
    const { id, label, token } = input as Record<string, unknown>;
    if (typeof id !== 'string' || typeof label !== 'string' || !label.trim() || label.length > 120 ||
      typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new BadRequestException();
    try {
      new Id(id);
    } catch {
      throw new BadRequestException();
    }
    try {
      return await this.dispatch(new LinkAgentCommand({ id, label: label.trim(), token }));
    } catch {
      throw new BadGatewayException('Inheriti Business could not complete the enrollment challenge.');
    }
  }
}
