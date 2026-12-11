import type { InstituteBranch } from '../institutes.types.js';

export interface PaginatedBranches {
  branches: InstituteBranch[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
