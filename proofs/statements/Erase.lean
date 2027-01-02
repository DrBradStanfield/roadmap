example : ∀ (s : State) (events : List Event),
    s.shown.1 ≤ (run s events).shown.1 := @epoch

example : ∀ (s : State) (i : Identity) (_idle : s.phase = .idle)
    (_same : i.1 = s.shown.1), (transition s (.read i)).1.shown = i := @latest

example : ∀ (i : Identity) (events : List Event),
    saves (run (initial i) events) = decide (first events = .shown) := @saveGate

example : ∀ (s : State) (msg : String),
    let (t, effects) := transition s (.ownFailed msg)
    t.shown = s.shown ∧ t.shownBy = s.shownBy ∧ t.pending = s.pending ∧ t.counted = s.counted ∧
    Effect.forget ∉ effects ∧ Effect.countRemoteChange ∉ effects := @ownFailed

example : ∀ (s : State) (e : Event) (_h : unreachable s),
    unreachable (transition s e).1 = true ↔ ¬ releases s e := @hidden

example : ∀ (s : State) (i : Identity) (n : Nat) (_shown : s.read = .shown)
    (_waiting : s.heard = some (i, .reading n) ∨ s.heard = some (i, .retrying n)),
    unreachable (transition s (.readFailed n)).1 = true := @failedRead

example : ∀ (s : State) (i : Identity) (_idle : s.phase = .idle) (_heard : s.heard.isSome),
    (transition s (.refused i)).2 =
      (if i ∈ s.said then [] else [.alertRefused]) ++ [.read (s.reads + 1)] ∧
    i ∈ (transition s (.refused i)).1.said := @retry

example : ∀ (s : State) (e : Event) (_h : Ready s), Ready (transition s e).1 := @readyStep

example : ∀ (s : State) (e : Event) (_h : Ready s),
    (transition s e).1.counted = logCount s e ++ s.counted ∧
    (s.counted.Nodup → (transition s e).1.counted.Nodup) ∧
    (logCount s e ≠ [] → e = .committed s.shown ∧ s.shownBy = .remote) := @countStep

example : ∀ (i : Identity) (events : List Event), (counts (initial i) events).Nodup := @once

example : ∀ (s : State) (i j : Identity) (r : Reach) (_h : s.heard = some (j, r)),
    (transition s (.arrived i)).1.heard.map Prod.fst =
      some (if i.1 < j.1 then j else i) := @heardEpoch

example : ∀ (s : State) (events : List Event) (_h : unreachable s)
    (_w : waiting s events), unreachable (run s events) = true := @throughRetries

example : ∀ (s : State) (i : Identity) (events : List Event) (_h : i ∈ s.said),
    Effect.alertRefused ∉ (transition (run s events) (.refused i)).2 := @saidOnce
