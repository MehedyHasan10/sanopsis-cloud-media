'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EnvironmentKind, OrganizationDto, Permission, ProjectDto } from '@cloudmedia/shared';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { storageGetJson, storageSetJson } from '@/lib/utils';

/**
 * Current organization / project / environment. Only ids are persisted (localStorage, wrapped in
 * try/catch by storage helpers); everything else is fetched from the API.
 *
 * Environments: a production project is the root; staging/development are child projects with
 * their own ids. `project` is the selected root, `activeProject` the selected environment's
 * project — use `projectId` (= activeProject.id) for every project-scoped call.
 */
export interface WorkspaceContextValue {
  organizations: OrganizationDto[];
  organization: OrganizationDto | null;
  setOrganizationId(id: string): void;
  /** Every accessible project of the organization, including environment children. */
  projects: ProjectDto[];
  /** Projects shown in the project switcher (environment roots). */
  rootProjects: ProjectDto[];
  /** Selected root project. */
  project: ProjectDto | null;
  /** Project of the selected environment (falls back to the root). */
  activeProject: ProjectDto | null;
  /** Effective project id for project-scoped API calls. */
  projectId: string | null;
  environment: EnvironmentKind | null;
  setProjectId(rootProjectId: string): void;
  setEnvironment(environment: EnvironmentKind): void;
  /** Permission check against the active project (falls back to the organization role). */
  can(permission: Permission): boolean;
  canOrg(permission: Permission): boolean;
  isLoading: boolean;
  error: unknown;
  refetch(): void;
}

interface PersistedWorkspace {
  organizationId?: string;
  projectByOrg?: Record<string, string>;
  environmentByProject?: Record<string, EnvironmentKind>;
}

const STORAGE_KEY = 'cloudmedia.workspace';
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function readPersisted(): PersistedWorkspace {
  if (typeof window === 'undefined') return {};
  return storageGetJson<PersistedWorkspace>(STORAGE_KEY, {});
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [persisted, setPersisted] = useState<PersistedWorkspace>(readPersisted);

  const update = useCallback((fn: (prev: PersistedWorkspace) => PersistedWorkspace) => {
    setPersisted((prev) => {
      const next = fn(prev);
      storageSetJson(STORAGE_KEY, next);
      return next;
    });
  }, []);

  const orgsQuery = useQuery({
    queryKey: qk.organizations.all,
    queryFn: () => api.get<OrganizationDto[]>('/organizations'),
  });
  const organizations = useMemo(() => orgsQuery.data ?? [], [orgsQuery.data]);
  const organization = useMemo(
    () => organizations.find((o) => o.id === persisted.organizationId) ?? organizations[0] ?? null,
    [organizations, persisted.organizationId],
  );

  const projectsQuery = useQuery({
    queryKey: qk.projects.list(organization?.id ?? null),
    queryFn: () => api.get<ProjectDto[]>('/projects', { query: { organizationId: organization!.id } }),
    enabled: !!organization,
  });
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);

  const rootProjects = useMemo(() => {
    const ids = new Set(projects.map((p) => p.id));
    return projects.filter((p) => !p.parentId || !ids.has(p.parentId));
  }, [projects]);

  const project = useMemo(() => {
    const wanted = organization ? persisted.projectByOrg?.[organization.id] : undefined;
    return rootProjects.find((p) => p.id === wanted) ?? rootProjects[0] ?? null;
  }, [rootProjects, organization, persisted.projectByOrg]);

  const environment: EnvironmentKind | null = useMemo(() => {
    if (!project) return null;
    const wanted = persisted.environmentByProject?.[project.id];
    if (wanted && project.environments.some((e) => e.environment === wanted)) return wanted;
    return project.environment;
  }, [project, persisted.environmentByProject]);

  const activeProject = useMemo(() => {
    if (!project) return null;
    if (!environment || environment === project.environment) return project;
    const ref = project.environments.find((e) => e.environment === environment);
    return (ref && projects.find((p) => p.id === ref.id)) ?? project;
  }, [project, environment, projects]);

  const setOrganizationId = useCallback((id: string) => update((prev) => ({ ...prev, organizationId: id })), [update]);

  const setProjectId = useCallback(
    (rootProjectId: string) => {
      const orgId = organization?.id;
      if (!orgId) return;
      update((prev) => ({ ...prev, projectByOrg: { ...prev.projectByOrg, [orgId]: rootProjectId } }));
    },
    [organization?.id, update],
  );

  const setEnvironment = useCallback(
    (env: EnvironmentKind) => {
      const rootId = project?.id;
      if (!rootId) return;
      update((prev) => ({ ...prev, environmentByProject: { ...prev.environmentByProject, [rootId]: env } }));
    },
    [project?.id, update],
  );

  const canOrg = useCallback((permission: Permission) => !!organization?.permissions.includes(permission), [organization]);
  const can = useCallback(
    (permission: Permission) => (activeProject ? activeProject.permissions.includes(permission) : canOrg(permission)),
    [activeProject, canOrg],
  );

  const { refetch: refetchOrgs } = orgsQuery;
  const { refetch: refetchProjects } = projectsQuery;
  const refetch = useCallback(() => {
    void refetchOrgs();
    void refetchProjects();
  }, [refetchOrgs, refetchProjects]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      organizations,
      organization,
      setOrganizationId,
      projects,
      rootProjects,
      project,
      activeProject,
      projectId: activeProject?.id ?? null,
      environment,
      setProjectId,
      setEnvironment,
      can,
      canOrg,
      isLoading: orgsQuery.isLoading || (!!organization && projectsQuery.isLoading),
      error: orgsQuery.error ?? projectsQuery.error,
      refetch,
    }),
    [
      organizations,
      organization,
      setOrganizationId,
      projects,
      rootProjects,
      project,
      activeProject,
      environment,
      setProjectId,
      setEnvironment,
      can,
      canOrg,
      orgsQuery.isLoading,
      orgsQuery.error,
      projectsQuery.isLoading,
      projectsQuery.error,
      refetch,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside <WorkspaceProvider>');
  return value;
}
