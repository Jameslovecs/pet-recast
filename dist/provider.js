/** Plug-in boundary for a future authorized server-side AI video-edit provider.
 * Never put credentials in browser code. `source` and `reference` are local Files.
 * A real adapter must obtain per-job upload consent and enforce a spending cap,
 * authenticate users, validate source/reference formats, create/poll/cancel jobs,
 * proxy downloads, delete uploads according to the documented retention policy.
 */
export const aiProvider = Object.freeze({
  id: "unconfigured",
  capabilities: {
    sourceVideo: false,
    referenceImage: false,
    referenceVideo: false,
    identityPreservationVerified: false,
  },
  async submit({ source, reference, signal } = {}) {
    void source;
    void reference;
    void signal;
    throw new Error(
      "AI_PROVIDER_NOT_CONFIGURED：尚未授权模型、预算或素材外发。",
    );
  },
  async status() {
    return { status: "unavailable", paidCalls: 0 };
  },
  async cancel() {
    return { status: "not_started" };
  },
});
