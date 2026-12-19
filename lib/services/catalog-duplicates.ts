import type { ZetaDatabaseState } from '@/lib/db/seed-data';
import { parseRupeesToPaise } from '@/lib/services/pricing';
import type { ProductDuplicateMatch, ServiceDuplicateMatch } from '@/types';

export interface ProductDuplicateQuery {
  name: string;
  categoryId?: string;
  brand?: string;
  variant?: string;
  unitLabel?: string;
  packSize?: string;
  mrpValue?: string | number | null;
  excludeProductId?: string;
}

export interface ServiceDuplicateQuery {
  name: string;
  categoryId?: string;
  scope?: string;
  inclusions?: string[];
  exclusions?: string[];
  durationMinutes?: number;
  conditions?: string | null;
  excludeServiceId?: string;
}

function normalizeText(value: string | null | undefined): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string | null | undefined): string[] {
  const norm = normalizeText(value);
  if (!norm) return [];
  return Array.from(new Set(norm.split(' ').filter((t) => t.length >= 2)));
}

function computeTokenOverlap(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const bSet = new Set(bTokens);
  let shared = 0;
  for (const t of aTokens) {
    if (bSet.has(t)) shared += 1;
  }
  const union = new Set([...aTokens, ...bTokens]).size;
  return union === 0 ? 0 : shared / union;
}

function normalizeStringList(items: string[] | undefined): string[] {
  if (!items) return [];
  return Array.from(
    new Set(
      items
        .map((item) => normalizeText(item))
        .filter((item) => item.length > 0)
    )
  ).sort();
}

/**
 * Non-blocking pre-create / edit Master Product duplicate check.
 * Surfaces matching and differing attributes without forcing a merge or blocking creation.
 */
export function findPotentialDuplicateProducts(
  db: ZetaDatabaseState,
  query: ProductDuplicateQuery
): ProductDuplicateMatch[] {
  const qName = normalizeText(query.name);
  const qNameTokens = tokenize(query.name);
  const qBrand = normalizeText(query.brand);
  const qVariant = normalizeText(query.variant);
  const qUnit = normalizeText(query.unitLabel);
  const qPack = normalizeText(query.packSize);

  let qMrpPaise: number | null = null;
  if (query.mrpValue !== undefined && query.mrpValue !== null && query.mrpValue !== '') {
    try {
      qMrpPaise = parseRupeesToPaise(query.mrpValue, { allowZero: true });
    } catch {
      qMrpPaise = null;
    }
  }

  const categoryNameById = new Map(db.productCategories.map((c) => [c.id, c.name]));
  const matches: ProductDuplicateMatch[] = [];

  for (const product of db.products) {
    if (query.excludeProductId && product.id === query.excludeProductId) continue;

    const matchingAttributes: string[] = [];
    const differingAttributes: string[] = [];
    let score = 0;

    const pName = normalizeText(product.name);
    const pNameTokens = tokenize(product.name);
    const nameOverlap = computeTokenOverlap(qNameTokens, pNameTokens);

    if (qName && pName === qName) {
      score += 50;
      matchingAttributes.push('Exact product name');
    } else if (qName && (pName.includes(qName) || qName.includes(pName))) {
      score += 36;
      matchingAttributes.push('Similar product name');
    } else if (nameOverlap >= 0.4) {
      score += Math.round(nameOverlap * 34);
      matchingAttributes.push('Overlapping product name terms');
    } else {
      differingAttributes.push(`Name ("${product.name}")`);
    }

    if (query.categoryId) {
      if (product.categoryId === query.categoryId) {
        score += 15;
        matchingAttributes.push('Same category');
      } else {
        differingAttributes.push(
          `Category (${categoryNameById.get(product.categoryId) || 'Other'})`
        );
      }
    }

    const pBrand = normalizeText(product.brand);
    if (qBrand || pBrand) {
      if (qBrand && pBrand && qBrand === pBrand) {
        score += 15;
        matchingAttributes.push(`Brand (${product.brand})`);
      } else if (qBrand && pBrand) {
        differingAttributes.push(`Brand (${product.brand || 'None'})`);
      }
    }

    const pVariant = normalizeText(product.variant);
    if (qVariant || pVariant) {
      if (qVariant && pVariant && qVariant === pVariant) {
        score += 10;
        matchingAttributes.push(`Variant (${product.variant})`);
      } else if (qVariant || pVariant) {
        differingAttributes.push(`Variant (${product.variant || 'None'})`);
      }
    }

    const pUnit = normalizeText(product.unitLabel);
    if (qUnit && pUnit) {
      if (qUnit === pUnit) {
        score += 7;
        matchingAttributes.push(`Unit (${product.unitLabel})`);
      } else {
        differingAttributes.push(`Unit (${product.unitLabel})`);
      }
    }

    const pPack = normalizeText(product.packSize);
    if (qPack || pPack) {
      if (qPack && pPack && qPack === pPack) {
        score += 8;
        matchingAttributes.push(`Pack size (${product.packSize})`);
      } else if (qPack || pPack) {
        differingAttributes.push(`Pack size (${product.packSize || 'None'})`);
      }
    }

    if (qMrpPaise !== null && product.mrpApplicable && product.mrpValue != null) {
      try {
        const pMrpPaise = parseRupeesToPaise(product.mrpValue, { allowZero: true });
        if (pMrpPaise === qMrpPaise) {
          score += 5;
          matchingAttributes.push(`MRP (₹${product.mrpValue})`);
        } else {
          differingAttributes.push(`MRP (₹${product.mrpValue})`);
        }
      } catch {
        // Ignore unparseable legacy MRP
      }
    }

    const hasNameSignal =
      (qName && (pName === qName || pName.includes(qName) || qName.includes(pName))) ||
      nameOverlap >= 0.4;

    if (hasNameSignal || score >= 40) {
      matches.push({
        productId: product.id,
        name: product.name,
        categoryId: product.categoryId,
        categoryName: categoryNameById.get(product.categoryId) || 'Uncategorized',
        brand: product.brand || '',
        variant: product.variant || '',
        unitLabel: product.unitLabel,
        packSize: product.packSize || '',
        mrpApplicable: Boolean(product.mrpApplicable),
        mrpValue: product.mrpValue ?? null,
        price: product.price,
        isActive: product.isActive,
        matchScore: Math.min(100, score),
        matchingAttributes,
        differingAttributes,
      });
    }
  }

  return matches.sort((a, b) => b.matchScore - a.matchScore).slice(0, 8);
}

/**
 * Non-blocking pre-create / edit Master Service duplicate check.
 * Explicitly highlights both matching and differing dimensions (scope, inclusions,
 * exclusions, duration, conditions) so identically named services with different
 * operational scopes are not mistakenly merged.
 */
export function findPotentialDuplicateServices(
  db: ZetaDatabaseState,
  query: ServiceDuplicateQuery
): ServiceDuplicateMatch[] {
  const qName = normalizeText(query.name);
  const qNameTokens = tokenize(query.name);
  const qScope = normalizeText(query.scope);
  const qScopeTokens = tokenize(query.scope);
  const qInclusions = normalizeStringList(query.inclusions);
  const qExclusions = normalizeStringList(query.exclusions);
  const qConditions = normalizeText(query.conditions);

  const categoryNameById = new Map(db.serviceCategories.map((c) => [c.id, c.name]));
  const matches: ServiceDuplicateMatch[] = [];

  for (const service of db.services) {
    if (query.excludeServiceId && service.id === query.excludeServiceId) continue;

    const matchingDimensions: string[] = [];
    const differingDimensions: string[] = [];
    let score = 0;

    const sName = normalizeText(service.name);
    const sNameTokens = tokenize(service.name);
    const nameOverlap = computeTokenOverlap(qNameTokens, sNameTokens);

    if (qName && sName === qName) {
      score += 45;
      matchingDimensions.push('Exact service name');
    } else if (qName && (sName.includes(qName) || qName.includes(sName))) {
      score += 32;
      matchingDimensions.push('Similar service name');
    } else if (nameOverlap >= 0.4) {
      score += Math.round(nameOverlap * 30);
      matchingDimensions.push('Overlapping service name terms');
    } else {
      differingDimensions.push(`Name ("${service.name}")`);
    }

    if (query.categoryId) {
      if (service.categoryId === query.categoryId) {
        score += 15;
        matchingDimensions.push('Same category');
      } else {
        differingDimensions.push(
          `Category (${categoryNameById.get(service.categoryId) || 'Other'})`
        );
      }
    }

    const sScope = normalizeText(service.scope);
    const sScopeTokens = tokenize(service.scope);
    if (qScope || sScope) {
      const scopeOverlap = computeTokenOverlap(qScopeTokens, sScopeTokens);
      if (qScope && sScope && (qScope === sScope || scopeOverlap >= 0.6)) {
        score += 15;
        matchingDimensions.push('Matching scope');
      } else {
        differingDimensions.push(
          service.scope ? `Different scope ("${service.scope}")` : 'Scope not defined on existing'
        );
      }
    }

    const sInclusions = normalizeStringList(service.inclusions);
    if (qInclusions.length > 0 || sInclusions.length > 0) {
      const incOverlap = computeTokenOverlap(qInclusions, sInclusions);
      if (qInclusions.length > 0 && sInclusions.length > 0 && incOverlap >= 0.5) {
        score += 10;
        matchingDimensions.push('Overlapping inclusions');
      } else {
        differingDimensions.push(
          `Inclusions differ (${sInclusions.length} on existing vs ${qInclusions.length} entered)`
        );
      }
    }

    const sExclusions = normalizeStringList(service.exclusions);
    if (qExclusions.length > 0 || sExclusions.length > 0) {
      const excOverlap = computeTokenOverlap(qExclusions, sExclusions);
      if (qExclusions.length > 0 && sExclusions.length > 0 && excOverlap >= 0.5) {
        score += 5;
        matchingDimensions.push('Overlapping exclusions');
      } else {
        differingDimensions.push(
          `Exclusions differ (${sExclusions.length} on existing vs ${qExclusions.length} entered)`
        );
      }
    }

    if (query.durationMinutes !== undefined) {
      if (service.durationMinutes === query.durationMinutes) {
        score += 8;
        matchingDimensions.push(`Duration (${service.durationMinutes} min)`);
      } else {
        differingDimensions.push(
          `Duration (${service.durationMinutes} min vs ${query.durationMinutes} min)`
        );
      }
    }

    const sConditions = normalizeText(service.conditions);
    if (qConditions || sConditions) {
      if (qConditions && sConditions && qConditions === sConditions) {
        score += 5;
        matchingDimensions.push('Matching conditions');
      } else {
        differingDimensions.push('Conditions differ');
      }
    }

    const hasNameSignal =
      (qName && (sName === qName || sName.includes(qName) || qName.includes(sName))) ||
      nameOverlap >= 0.4;

    if (hasNameSignal || score >= 35) {
      const normalizedScore = Math.min(100, score);
      const similarityLevel: ServiceDuplicateMatch['similarityLevel'] =
        normalizedScore >= 70 ? 'HIGH' : normalizedScore >= 45 ? 'MODERATE' : 'LOW';

      matches.push({
        serviceId: service.id,
        name: service.name,
        categoryId: service.categoryId,
        categoryName: categoryNameById.get(service.categoryId) || 'Uncategorized',
        scope: service.scope || '',
        inclusions: service.inclusions || [],
        exclusions: service.exclusions || [],
        conditions: service.conditions ?? null,
        durationMinutes: service.durationMinutes,
        price: service.price,
        isActive: service.isActive,
        similarityLevel,
        matchScore: normalizedScore,
        matchingDimensions,
        differingDimensions,
      });
    }
  }

  return matches.sort((a, b) => b.matchScore - a.matchScore).slice(0, 8);
}
