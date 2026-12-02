import { Column, Entity, MigrationInterface, PrimaryColumn, QueryRunner, DataSourceOptions } from 'typeorm';

@Entity('partner_exports')
export class PartnerExport {
  @PrimaryColumn('varchar', { length: 80 })
  id!: string;

  @Column('varchar', { length: 16 })
  status!: 'pending' | 'completed';
}

export class CreatePartnerExports1760000000000 implements MigrationInterface {
  async up(query: QueryRunner): Promise<void> {
    await query.query(
      "CREATE TABLE partner_exports (id varchar(80) PRIMARY KEY, status varchar(16) NOT NULL CHECK (status IN ('pending', 'completed')))",
    );
  }

  async down(query: QueryRunner): Promise<void> {
    await query.query('DROP TABLE partner_exports');
  }
}

export function databaseOptions(): DataSourceOptions {
  const username = process.env.DB_USER;
  const password = process.env.DB_PASSWORD;
  if (!username || !password) throw new Error('Database credentials are required.');
  return {
    type: 'postgres',
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? '55432'),
    database: process.env.DB_NAME ?? 'partner_export',
    username,
    password,
    entities: [PartnerExport],
    migrations: [CreatePartnerExports1760000000000],
    synchronize: false,
    logging: false,
    connectTimeoutMS: 5_000,
    extra: { statement_timeout: 5_000 },
  };
}
