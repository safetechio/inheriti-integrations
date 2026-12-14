import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SafeKeyAgentDeployment } from '@safetech/safekey-agent-sdk';
import { SafeKeyAgentModule } from '@safetech/safekey-agent-sdk/nestjs';
import { AgentFiles } from './agent-files.js';
import { MainController } from './main.controller.js';
import { FileAgentPolicy } from './file-agent-policy.js';

const files = new AgentFiles();
const environment = SafeKeyAgentDeployment.parse(process.env.SAFEKEY_AGENT_ENV);
const identity = await files.identity();
const port = Number(process.env.PORT ?? '8080');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Agent port.');

@Module({
  imports: [SafeKeyAgentModule.register({
    environment,
    identity,
    ...await files.releaseTrust(environment, identity),
    custodyKeyProvider: files.custodyKeys(),
    loadInstallation: () => files.installation(),
    custodyDatabasePath: files.databasePath,
    policy: new FileAgentPolicy(files),
  })],
  controllers: [MainController],
  providers: [{ provide: AgentFiles, useValue: files }],
})
class AgentModule {}

const app = await NestFactory.create<NestExpressApplication>(AgentModule, { bodyParser: false });
app.useBodyParser('json', { limit: '4kb' });
app.enableShutdownHooks();
await app.listen(port, process.env.SAFEKEY_AGENT_BIND_HOST ?? '127.0.0.1');
