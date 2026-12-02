import { api } from '../index';
import type { APIToken, APITokenCreated, Invitation, Member, Organization, OrgResponse, Role } from '../types';

export interface CreateOrgInput {
  name: string;
  slug?: string;
}

export interface InviteInput {
  email: string;
  role: Role;
}

export const orgService = {
  create: (input: CreateOrgInput): Promise<Organization> => api.post<Organization>('/orgs', input).then((r) => r.data),
  list: (): Promise<Organization[]> => api.get<Organization[]>('/orgs').then((r) => r.data),
  get: (slug: string): Promise<OrgResponse> => api.get<OrgResponse>(`/orgs/${slug}`).then((r) => r.data),
  rename: (slug: string, name: string): Promise<Organization> => api.patch<Organization>(`/orgs/${slug}`, { name }).then((r) => r.data),
  delete: (slug: string): Promise<void> => api.delete(`/orgs/${slug}`).then(() => undefined),

  listMembers: (slug: string): Promise<Member[]> => api.get<Member[]>(`/orgs/${slug}/members`).then((r) => r.data),
  addMember: (slug: string, email: string, role: Role): Promise<Member> =>
    api.post<Member>(`/orgs/${slug}/members`, { email, role }).then((r) => r.data),
  setMemberRole: (slug: string, userID: string, role: Role): Promise<Member> =>
    api.patch<Member>(`/orgs/${slug}/members/${userID}`, { role }).then((r) => r.data),
  removeMember: (slug: string, userID: string): Promise<void> =>
    api.delete(`/orgs/${slug}/members/${userID}`).then(() => undefined),

  listInvitations: (slug: string): Promise<Invitation[]> => api.get<Invitation[]>(`/orgs/${slug}/invitations`).then((r) => r.data),
  invite: (slug: string, input: InviteInput): Promise<Invitation> =>
    api.post<Invitation>(`/orgs/${slug}/invitations`, input).then((r) => r.data),
  acceptInvitation: (token: string): Promise<Member> => api.post<Member>('/invitations/accept', { token }).then((r) => r.data),

  listTokens: (slug: string): Promise<APIToken[]> => api.get<APIToken[]>(`/orgs/${slug}/api-tokens`).then((r) => r.data),
  createToken: (slug: string, name: string): Promise<APITokenCreated> =>
    api.post<APITokenCreated>(`/orgs/${slug}/api-tokens`, { name }).then((r) => r.data),
  revokeToken: (slug: string, id: string): Promise<void> => api.delete(`/orgs/${slug}/api-tokens/${id}`).then(() => undefined),
};
