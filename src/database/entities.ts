import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** A template: its id and where its files live in object storage. */
@Entity('templates')
export class Template {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Human-friendly unique name, e.g. `invoice`. */
  @Column({ type: 'text', unique: true })
  name: string;

  /** Key of the template's HTML in the templates bucket. */
  @Column({ name: 'storage_path', type: 'text' })
  storagePath: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/** An API key: only its public id and a SHA-256 of the whole key are kept. */
@Entity('api_keys')
export class ApiKey {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text' })
  hash: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  /** See `PERMISSIONS`: what the key may do beyond reading and rendering. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  permissions: string[];
}
