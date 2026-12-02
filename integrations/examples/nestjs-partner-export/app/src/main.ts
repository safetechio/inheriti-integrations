import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { Controller, Get, Module, NotFoundException, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { databaseOptions, PartnerExport } from './database';

@Controller('exports')
class ExportController {
  constructor(@InjectRepository(PartnerExport) private readonly exports: Repository<PartnerExport>) {}

  @Get(':id')
  async find(@Param('id') id: string) {
    if (!/^[a-z0-9-]{1,80}$/.test(id)) throw new NotFoundException();
    const record = await this.exports.findOneBy({ id });
    if (!record) throw new NotFoundException();
    return record;
  }
}

@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: () => ({ ...databaseOptions(), retryAttempts: 1 }) }),
    TypeOrmModule.forFeature([PartnerExport]),
  ],
  controllers: [ExportController],
})
class AppModule {}

async function withDatabase(operation: (source: DataSource) => Promise<void>) {
  const source = await new DataSource(databaseOptions()).initialize();
  try {
    await operation(source);
  } finally {
    await source.destroy();
  }
}

async function smoke() {
  const id = `smoke-${randomUUID()}`;
  await withDatabase(async (source) => {
    const records = source.getRepository(PartnerExport);
    await records.insert({ id, status: 'pending' });
    try {
      assert.equal((await records.findOneByOrFail({ id })).status, 'pending');
      await records.update({ id }, { status: 'completed' });
      const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      try {
        await app.listen(0, '127.0.0.1');
        const response = await fetch(`${await app.getUrl()}/exports/${id}`, { signal: AbortSignal.timeout(5_000) });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { id, status: 'completed' });
      } finally {
        await app.close();
      }
    } finally {
      await records.delete({ id });
    }
  });
  console.log('Verified PostgreSQL write and NestJS API read.');
}

async function main() {
  switch (process.argv[2]) {
    case 'migrate':
      await withDatabase(async (source) => { await source.runMigrations(); });
      return;
    case 'smoke':
      await smoke();
      return;
    case 'serve': {
      const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      app.enableShutdownHooks();
      await app.listen(Number(process.env.PORT ?? '3005'), '127.0.0.1');
      return;
    }
    default:
      throw new Error('Expected migrate, smoke, or serve.');
  }
}

main().catch(() => {
  console.error('Partner export failed. Check the database address, credentials, and migration status.');
  process.exitCode = 1;
});
