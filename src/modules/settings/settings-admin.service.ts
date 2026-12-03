import { Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import {
  BRANCH_FALLBACKS,
  BRANCH_SETTINGS,
  type BranchSettings,
} from './definitions/branch.settings.js';
import {
  COMPANY_SETTINGS,
  type CompanySettings,
} from './definitions/company.settings.js';
import type { SettingsGroup } from './definitions/settings-group.js';
import { SettingsService, type SettingsTarget } from './settings.service.js';

/** A branch's settings: its own values, and what is in effect there. */
export interface BranchSettingsView {
  /** What the branch set; null keys use the company's (see `effective`). */
  values: BranchSettings;
  /** The branch's values with the company's filled in where it set none. */
  effective: BranchSettings;
}

/**
 * Settings as the API shows and changes them: image keys become links,
 * uploads are stored and the replaced files deleted, and branch settings
 * come with the company values they fall back to.
 */
@Injectable()
export class SettingsAdminService {
  constructor(
    private readonly settings: SettingsService,
    private readonly images: PublicImagesService,
  ) {}

  async view<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    target: SettingsTarget = {},
  ): Promise<z.infer<S>> {
    return this.withLinks(group, await this.settings.view(group, target));
  }

  /** PATCH: changes the keys sent; an image set to null is deleted. */
  async update<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    patch: Record<string, unknown>,
    actorId: string,
    target: SettingsTarget = {},
  ): Promise<z.infer<S>> {
    const removed = Object.keys(group.images ?? {}).filter(
      (key) => key in patch && patch[key] === null,
    );
    const before = removed.length
      ? ((await this.settings.get(group, target)) as Record<string, unknown>)
      : {};
    const after = await this.settings.update(group, patch, actorId, target);
    for (const key of removed) {
      await this.images.delete(before[key] as string | null);
    }
    return this.withLinks(group, after);
  }

  /** Stores an uploaded image in a slot, replacing (and deleting) the old one. */
  async uploadImage<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    key: string,
    file: Buffer,
    actorId: string,
    target: SettingsTarget = {},
  ): Promise<z.infer<S>> {
    const slot = this.slot(group, key);
    const stored = await this.images.store(file, slot.maxEdge, key, actorId);
    let previous: string | null;
    try {
      previous = await this.settings.setImage(
        group,
        key,
        stored,
        actorId,
        target,
      );
    } catch (err) {
      await this.images.delete(stored);
      throw err;
    }
    await this.images.delete(previous);
    return this.view(group, target);
  }

  async removeImage<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    key: string,
    actorId: string,
    target: SettingsTarget = {},
  ): Promise<z.infer<S>> {
    this.slot(group, key);
    const previous = await this.settings.setImage(
      group,
      key,
      null,
      actorId,
      target,
    );
    await this.images.delete(previous);
    return this.view(group, target);
  }

  async branchView(branchId: string): Promise<BranchSettingsView> {
    const [values, company] = await Promise.all([
      this.settings.view(BRANCH_SETTINGS, { branchId }),
      this.settings.get(COMPANY_SETTINGS),
    ]);
    return {
      values: this.withLinks(BRANCH_SETTINGS, values),
      effective: this.withLinks(
        BRANCH_SETTINGS,
        effectiveBranchSettings(values, company),
      ),
    };
  }

  /** The image keys of a group's values as public links. */
  withLinks<T>(group: SettingsGroup, values: T): T {
    const linked = { ...values } as Record<string, unknown>;
    for (const key of Object.keys(group.images ?? {})) {
      linked[key] = this.images.url(linked[key] as string | null);
    }
    return linked as T;
  }

  private slot(group: SettingsGroup, key: string) {
    const slot = group.images?.[key];
    if (!slot) {
      throw new NotFoundException(
        `No image "${key}" in ${group.name} settings; use one of: ${Object.keys(group.images ?? {}).join(', ')}.`,
      );
    }
    return slot;
  }
}

/** A branch's values with the company's in the keys it left empty. */
export function effectiveBranchSettings(
  branch: BranchSettings,
  company: CompanySettings,
): BranchSettings {
  const effective = { ...branch };
  for (const [own, fallback] of Object.entries(BRANCH_FALLBACKS) as [
    keyof typeof BRANCH_FALLBACKS,
    keyof CompanySettings,
  ][]) {
    effective[own] ??= company[fallback] as string | null;
  }
  return effective;
}
