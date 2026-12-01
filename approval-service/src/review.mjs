/* Which proposal fields the rig's signature covers, so a review page can
 * build its headline from them alone.
 *
 * The rig signs, with the local key it shares between agentd, MATLAB and
 * LabNode, only what it will execute, and checks it again before acting:
 *   assistant_plan  plan.args (action, args, out_dir) and plan.expected_revision,
 *                   for payload.experiment_id (agentd ownerApproval.ts claimPlan,
 *                   MATLAB assistant_run_action).
 *   labnode_rule    MATLAB's signed rule request: plan.args (the LabNode apply:
 *                   device, tool, args), plan.preview.changes (key, from, to),
 *                   plan.context (run_id, run_revision), plan.requested_by and
 *                   plan.reason (assistant_rule_change.m, LabNode create_proposal).
 * The portal checks rig_id, session_id, proposal_id, experiment_id and
 * expires_at against the paired session. Nothing else is covered: titles,
 * summaries (plan_text), a plan's described from -> to changes, devices, risks,
 * warnings, the client name and the assistant's review reason. */

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim() ? value : null;
const clip = (value, size) => value.length > size ? value.slice(0, size - 1) + "…" : value;
// A value exactly as signed: strings quoted, so "5" and 5 differ.
export const shown = (value) => value === undefined ? "(none)" : JSON.stringify(value);
const list = (value) => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
// A plan's described change ({device, setting, from, to, units}) or any other item, as text.
const described = (item) => {
  const asText = (value) => typeof value === "string" ? value : JSON.stringify(value) ?? "";
  if (plain(item) && item.setting !== undefined) {
    const from = item.from === undefined ? "" : asText(item.from) + " → ";
    return `${item.device ? asText(item.device) + " " : ""}${asText(item.setting)}: ${from}${asText(item.to)}${item.units ? " " + asText(item.units) : ""}`;
  }
  return asText(item);
};
// Leaf values of the signed arguments as {name: "a.b", to}.
function leaves(value, prefix, out, depth = 0) {
  for (const [key, item] of Object.entries(value)) {
    const name = prefix ? prefix + "." + key : key;
    if (plain(item) && Object.keys(item).length && depth < 6) leaves(item, name, out, depth + 1);
    else out.push({ name, to: item, hasFrom: false });
  }
  return out;
}

export function review(p) {
  const payload = plain(p.payload) ? p.payload : {};
  const plan = plain(payload.plan) ? payload.plan : {};
  const preview = plain(plan.preview) ? plan.preview : {};
  const proposal = text(p.proposal_id) ?? text(payload.proposal_id) ?? "";
  let signed = { kind: "unknown", device: null, action: null, changes: [], toolArgs: undefined, outDir: null,
    run: null, revision: null, requester: null, reason: null };
  if (payload.kind === "labnode_rule" && plain(plan.args)) {
    const apply = plan.args, context = plain(plan.context) ? plan.context : {}, by = plain(plan.requested_by) ? plan.requested_by : {};
    signed = { ...signed, kind: "labnode_rule", device: text(apply.device), action: text(apply.tool), toolArgs: apply.args,
      changes: list(preview.changes).map((c) => plain(c) ? { name: String(c.key ?? "(unnamed)"), from: c.from, to: c.to, hasFrom: true }
        : { name: "(unreadable change)", to: c, hasFrom: false }),
      run: text(context.run_id), revision: text(context.run_revision), reason: text(plan.reason),
      requester: [text(by.name), text(by.role) && `(${by.role})`, text(by.node) && `on ${by.node}`].filter(Boolean).join(" ") || null };
  } else if (payload.kind === "assistant_plan" && plain(plan.args)) {
    const inner = plain(plan.args.args) ? plan.args.args : {};
    const deviceKey = ["camera", "dmd", "device"].find((key) => text(inner[key]));
    const rest = Object.fromEntries(Object.entries(inner).filter(([key]) => key !== deviceKey));
    signed = { ...signed, kind: "assistant_plan", device: deviceKey ? inner[deviceKey] : null, action: text(plan.args.action),
      changes: leaves(rest, "", []), outDir: text(plan.args.out_dir), revision: text(plan.expected_revision) };
  }
  const where = signed.device ? " on " + clip(signed.device, 80) : "";
  const headline = signed.kind === "labnode_rule" ? `Rule change${where}${signed.action ? " · " + clip(signed.action, 60) : ""}`
    : signed.kind === "assistant_plan" ? clip(signed.action || "Assistant action", 80) + where
    : "Request " + clip(proposal, 80);
  const one = (c) => clip(c.name, 40) + (c.hasFrom ? ": " + clip(shown(c.from), 40) + " → " : " → ") + clip(shown(c.to), 40);
  const summary = signed.changes.slice(0, 3).map(one).join("; ") + (signed.changes.length > 3 ? `; +${signed.changes.length - 3} more` : "");
  const rule = signed.kind === "labnode_rule";
  return {
    ...signed, headline, summary, experiment: text(payload.experiment_id), proposal,
    description: {
      title: text(plan.title) ?? text(payload.title),
      summary: text(preview.summary) ?? text(plan.summary),
      reason: rule ? null : text(plan.reason) ?? text(preview.reason),
      changes: rule ? [] : list(preview.changes ?? plan.changes).map(described),
      devices: rule ? [] : list(preview.devices ?? plan.devices).map(described),
      risks: [...list(preview.risks), ...list(preview.warnings)].map(described),
      requester: rule ? null : text(plan.client) ?? text(plan.requested_by),
    },
  };
}
