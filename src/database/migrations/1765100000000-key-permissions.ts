import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What a client key may do beyond reading and rendering (`templates:write`). */
export class KeyPermissions1765100000000 implements MigrationInterface {
  name = 'KeyPermissions1765100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "api_keys" ADD COLUMN "permissions" text[] NOT NULL DEFAULT '{}'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_keys" DROP COLUMN "permissions"`);
  }
}
