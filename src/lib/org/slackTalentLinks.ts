import { buildOrgHref } from "@/lib/org/routes";
import { orgHomeRolesHref } from "@/lib/org/homeScreen";

const DEFAULT_PUBLIC_SITE_URL = "https://matchharper.com";
const MARKER_LABEL_PATTERN = String.raw`((?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])+)`;
const ORG_PAGE_MARKER_PATTERN = new RegExp(
  String.raw`\[${MARKER_LABEL_PATTERN}\]\((home|roles|team)\)`,
  "g"
);
const ROLE_MARKER_PATTERN = new RegExp(
  String.raw`\[${MARKER_LABEL_PATTERN}\]\(role:([^)]+)\)`,
  "g"
);
const TALENT_MARKER_PATTERN = new RegExp(
  String.raw`\[${MARKER_LABEL_PATTERN}\]\(talent:([^)]+)\)`,
  "g"
);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type SlackTalentRecommendationTarget = {
  recommendationId: string;
  roleId: string;
  talentId: string;
};

export type SlackTalentLinkTarget =
  | SlackTalentRecommendationTarget
  | { talentId: string }
  | { profileUrl: string; talentId: string };

export type SlackRoleLinkTarget = {
  roleId: string;
};

export type SlackTalentRecommendationRow = SlackTalentRecommendationTarget & {
  recommendedAt: string;
};

function normalizeSiteOrigin(value?: string | null) {
  const configured = String(value ?? "").trim() || DEFAULT_PUBLIC_SITE_URL;
  const candidate = /^https?:\/\//i.test(configured)
    ? configured
    : `https://${configured}`;
  try {
    return new URL(candidate).origin;
  } catch {
    return DEFAULT_PUBLIC_SITE_URL;
  }
}

function normalizedTalentId(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function escapeSlackText(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeSlackLinkLabel(value: unknown) {
  return escapeSlackText(value).replace(/\|/g, "&#124;");
}

const SLACK_STYLE_PRIVATE_MARKER_PATTERN =
  /<(role|talent):([^|<>\s]+)\|([^<>\r\n]+)>/gi;

/**
 * A private Harper link written in Slack's `<target|label>` form names the same
 * Role or person as `[label](role:…)` / `[label](talent:…)`; read it as that marker.
 */
export function normalizeSlackStylePrivateMarkers(message: string) {
  return String(message ?? "").replace(
    SLACK_STYLE_PRIVATE_MARKER_PATTERN,
    (_match, kind: string, id: string, label: string) =>
      `[${label.replace(/[[\]]/g, "")}](${kind.toLowerCase()}:${id})`
  );
}

export function extractSlackTalentMarkerIds(rawMessage: string) {
  const message = normalizeSlackStylePrivateMarkers(rawMessage);
  const talentIds = new Set<string>();
  for (const match of message.matchAll(TALENT_MARKER_PATTERN)) {
    const talentId = normalizedTalentId(match[2]);
    if (UUID_PATTERN.test(talentId)) talentIds.add(talentId);
  }
  return [...talentIds];
}

export function extractSlackRoleMarkerIds(rawMessage: string) {
  const message = normalizeSlackStylePrivateMarkers(rawMessage);
  const roleIds = new Set<string>();
  for (const match of message.matchAll(ROLE_MARKER_PATTERN)) {
    const roleId = normalizedTalentId(match[2]);
    if (UUID_PATTERN.test(roleId)) roleIds.add(roleId);
  }
  return [...roleIds];
}

/**
 * Rows must be newest-first within a Role. Recommendation recency cannot
 * establish which Role a person reference means in an unscoped conversation.
 */
export function selectSlackTalentLinkTargets(args: {
  preferredRoleId?: string | null;
  rows: SlackTalentRecommendationRow[];
}) {
  const preferredRoleId = String(args.preferredRoleId ?? "").trim();
  const rowsByTalentId = new Map<string, SlackTalentRecommendationRow[]>();
  for (const row of args.rows) {
    const talentId = normalizedTalentId(row.talentId);
    rowsByTalentId.set(talentId, [...(rowsByTalentId.get(talentId) ?? []), row]);
  }
  return [...rowsByTalentId].map(([talentId, rows]): SlackTalentLinkTarget => {
    const row = preferredRoleId
      ? rows.find(row => row.roleId === preferredRoleId)
      : new Set(rows.map(row => row.roleId)).size === 1 ? rows[0] : undefined;
    return row
      ? { talentId: row.talentId, roleId: row.roleId, recommendationId: row.recommendationId }
      : { talentId };
  });
}

export function buildSlackTalentProfileUrl(args: {
  publicSiteUrl?: string | null;
  target: SlackTalentRecommendationTarget | { talentId: string };
  workspaceId: string;
}) {
  const href = "roleId" in args.target ? buildOrgHref({
    detail: {
      recommendationId: args.target.recommendationId,
      talentId: args.target.talentId,
    },
    orgId: args.workspaceId,
    page: "role",
    roleId: args.target.roleId,
    tab: "pipeline",
    view: "pipeline",
  }) : buildOrgHref({
    detail: { talentId: args.target.talentId },
    orgId: args.workspaceId,
    page: "home",
  });
  return new URL(
    href,
    `${normalizeSiteOrigin(args.publicSiteUrl)}/`
  ).toString();
}

export function buildSlackWorkspacePageUrl(args: {
  page: "home" | "roles" | "team";
  publicSiteUrl?: string | null;
  workspaceId: string;
}) {
  const href =
    args.page === "roles"
      ? orgHomeRolesHref(args.workspaceId)
      : buildOrgHref({ orgId: args.workspaceId, page: args.page });
  return new URL(
    href,
    `${normalizeSiteOrigin(args.publicSiteUrl)}/`
  ).toString();
}

export function buildSlackRolePipelineUrl(args: {
  publicSiteUrl?: string | null;
  roleId: string;
  workspaceId: string;
}) {
  const href = buildOrgHref({
    orgId: args.workspaceId,
    page: "role",
    roleId: args.roleId,
    tab: "pipeline",
    view: "pipeline",
  });
  return new URL(
    href,
    `${normalizeSiteOrigin(args.publicSiteUrl)}/`
  ).toString();
}

/**
 * Converts the company-side LLM's private talent marker into Slack mrkdwn.
 * Unresolved markers become plain names so internal IDs never reach Slack.
 */
export function renderSlackTalentLinks(args: {
  message: string;
  publicSiteUrl?: string | null;
  targets: SlackTalentLinkTarget[];
  workspaceId: string;
}) {
  const targetByTalentId = new Map(
    args.targets.map((target) => [normalizedTalentId(target.talentId), target])
  );
  return args.message.replace(
    TALENT_MARKER_PATTERN,
    (_marker, rawName: string, rawTalentId: string) => {
      const target = targetByTalentId.get(normalizedTalentId(rawTalentId));
      if (!target) return escapeSlackText(rawName);
      const url =
        "profileUrl" in target
          ? target.profileUrl
          : buildSlackTalentProfileUrl({
              publicSiteUrl: args.publicSiteUrl,
              target,
              workspaceId: args.workspaceId,
            });
      return `<${url}|${escapeSlackLinkLabel(rawName)}>`;
    }
  );
}

/**
 * Converts all private company-side LLM navigation markers into Slack mrkdwn.
 * Dynamic markers are linked only after their IDs have been resolved inside
 * the current workspace. Unresolved markers become plain labels so private IDs
 * never reach Slack.
 */
export function renderSlackOrgLinks(args: {
  message: string;
  publicSiteUrl?: string | null;
  roleTargets: SlackRoleLinkTarget[];
  talentTargets: SlackTalentLinkTarget[];
  workspaceId: string;
}) {
  const roleTargetById = new Map(
    args.roleTargets.map((target) => [
      normalizedTalentId(target.roleId),
      target,
    ])
  );
  const withTalentLinks = renderSlackTalentLinks({
    message: normalizeSlackStylePrivateMarkers(args.message),
    publicSiteUrl: args.publicSiteUrl,
    targets: args.talentTargets,
    workspaceId: args.workspaceId,
  });
  const withRoleLinks = withTalentLinks.replace(
    ROLE_MARKER_PATTERN,
    (_marker, rawLabel: string, rawRoleId: string) => {
      const target = roleTargetById.get(normalizedTalentId(rawRoleId));
      if (!target) return escapeSlackText(rawLabel);
      const url = buildSlackRolePipelineUrl({
        publicSiteUrl: args.publicSiteUrl,
        roleId: target.roleId,
        workspaceId: args.workspaceId,
      });
      return `<${url}|${escapeSlackLinkLabel(rawLabel)}>`;
    }
  );
  return withRoleLinks.replace(
    ORG_PAGE_MARKER_PATTERN,
    (_marker, rawLabel: string, page: "home" | "roles" | "team") => {
      const url = buildSlackWorkspacePageUrl({
        page,
        publicSiteUrl: args.publicSiteUrl,
        workspaceId: args.workspaceId,
      });
      return `<${url}|${escapeSlackLinkLabel(rawLabel)}>`;
    }
  );
}
