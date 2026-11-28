// Tracks completion events separately from DOM appearance. A mounted completed turn can be history.
class PromptReaderAutoRead {
  #byId = new Map();
  #byTurn = new WeakMap();
  #submission;
  #sequence = 0;

  reset(keepSubmission = false) {
    this.#byId.clear();
    this.#byTurn = new WeakMap();
    this.#sequence = 0;
    if (keepSubmission && this.#submission) this.#submission.sequence = 0;
    else this.#submission = undefined;
  }

  submitted(now, regenerate) {
    this.#submission = { sequence: this.#sequence, expires: now + 120_000, now, regenerate };
  }

  recentSubmission(now) {
    return Boolean(this.#submission && now - this.#submission.now < 10_000);
  }

  #record(response) {
    const { identity, turn } = response;
    let record = (identity && this.#byId.get(identity)) || this.#byTurn.get(turn);
    if (!record) record = { sequence: ++this.#sequence };
    this.#byTurn.set(turn, record);
    if (identity) this.#byId.set(identity, record);
    return record;
  }

  handled(response) {
    const record = this.#record(response);
    record.pending = false;
    record.regenerated = false;
    record.userSubmitted = false;
    record.readyAt = undefined;
    record.completed = response.signature;
    record.completedId = response.identity;
  }

  scan(responses, enabled, now, dispatch = true, requireSubmission = false) {
    const latest = responses.at(-1);
    if (this.#submission?.expires < now) this.#submission = undefined;
    let ready;
    let delay;
    for (const response of responses) {
      const record = this.#record(response);
      const submission = response === latest && this.#submission;
      const submitted = submission && (record.sequence > submission.sequence ||
        (submission.regenerate && (response.status === 'streaming' ||
          record.completed !== response.signature || record.completedId !== response.identity)));
      if (submitted && response.status !== 'unconfirmed') {
        record.pending = true;
        record.regenerated = submission.regenerate;
        record.userSubmitted = true;
        this.#submission = undefined;
      }

      if (response.status !== 'complete') {
        // A composer-wide Stop button can be present while the previous answer is still the last
        // mounted turn. Arm an existing answer only from its own streaming signal or submission.
        if (response.turnStreaming && !requireSubmission) record.pending = true;
        record.readyAt = undefined;
        continue;
      }

      const changed = record.completed !== response.signature || record.completedId !== response.identity;
      if (enabled && record.pending && (!requireSubmission || record.userSubmitted) && (changed || record.regenerated)) {
        if (record.readySignature !== response.signature || record.readyAt === undefined) {
          record.readySignature = response.signature;
          record.readyAt = now + 300;
        }
        if (record.readyAt > now) {
          const remaining = Math.ceil(record.readyAt - now);
          delay = Math.min(delay ?? remaining, remaining);
          continue;
        }
        if (!dispatch) {
          delay = 0;
          continue;
        }
        ready = response;
      }
      this.handled(response);
    }
    return { ready, delay };
  }
}
