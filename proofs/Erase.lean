import Lean
open Lean

abbrev Identity := Int × Nat

inductive Phase where
  | idle | erasing (refused : Option Identity)
  deriving ToJson, DecidableEq

inductive FirstRead where
  | pending | shown | failed
  deriving ToJson, DecidableEq

inductive Origin where
  | own | remote
  deriving ToJson, DecidableEq

inductive Reach where
  | reading (id : Nat) | retrying (id : Nat) | failed
  deriving ToJson, DecidableEq

abbrev Heard := Identity × Reach

structure State where
  phase : Phase := .idle
  read : FirstRead := .pending
  shown : Identity
  shownBy : Origin := .own
  heard : Option Heard := none
  reads : Nat := 0
  said : List Identity := []
  counted : List Identity := []
  pending : Option Identity := none
  deriving ToJson

inductive Event where
  | ownStart | ownEnd (identity : Identity) (message : String) | ownFailed (message : String)
  | arrived (identity : Identity) | read (identity : Identity)
  | refused (askedUnder : Identity) | loaded (shown : Bool)
  | committed (identity : Identity) | readFailed (id : Nat)
  deriving FromJson

inductive Effect where
  | clearDrafts | forget | read (id : Nat) | rereadRefused
  | countRemoteChange | alertRefused | sayOutcome (message : String)
  deriving ToJson, DecidableEq

abbrev Step := State × List Effect

def initial (i : Identity) : State := { shown := i }

def saves (s : State) : Bool := decide (s.read = .shown)

def unreachable (s : State) : Bool :=
  saves s && match s.heard with
  | some (_, .failed) | some (_, .retrying _) => true
  | _ => false

def add (xs : List Identity) (i : Identity) :=
  if i ∈ xs then xs else i :: xs

def asked (s : State) (before after : List Effect := []) : Step :=
  let id := s.reads + 1
  let heard := s.heard.map fun (i, r) =>
    (i, match r with | .reading _ => Reach.reading id | _ => .retrying id)
  ({ s with reads := id, heard }, before ++ [.read id] ++ after)

def replaces (i j : Identity) : Prop := i ≠ j ∧ j.1 ≤ i.1
instance (i j : Identity) : Decidable (replaces i j) := by unfold replaces; infer_instance

def display (s : State) (i : Identity) (byWhom : Origin) : State :=
  { s with shown := i, shownBy := byWhom, pending := if byWhom = .remote ∧ i ∉ s.counted then some i else none }

def ownEnd (s : State) (i : Identity) (msg : String) : Step :=
  let theirs := s.heard.map Prod.fst = some i
  let above := s.heard.bind fun (j, _) =>
    if i.1 < j.1 then some (j, Reach.reading s.reads) else none
  let next := { s with phase := .idle, heard := above, said := add s.said s.shown }
  let shown := if replaces i s.shown then display next i (if theirs then .remote else .own) else next
  if theirs ∨ above.isSome then asked shown [.forget, .clearDrafts] [.sayOutcome msg]
  else (shown, [.forget, .clearDrafts, .sayOutcome msg])

def arrive (s : State) (i : Identity) : Heard :=
  match s.heard with
  | none => (i, .reading s.reads)
  | some (j, r) => (if i.1 < j.1 then j else i, r)

def transition (s : State) : Event → Step
  | .read i =>
    if s.phase ≠ .idle then (s, []) else
    let seen := if s.read = .pending then s else { s with heard := none }
    if replaces i s.shown then (display seen i .remote, [.clearDrafts]) else (seen, [])
  | .committed i =>
    if s.pending = some i then
      ({ s with pending := none, counted := add s.counted i }, [.countRemoteChange])
    else (s, [])
  | .arrived i =>
    let next := { s with heard := some (arrive s i) }
    if s.phase = .idle ∧ s.read ≠ .pending then asked next else (next, [])
  | .loaded shown =>
    if s.read ≠ .pending then (s, []) else
    let next := { s with read := if shown then .shown else .failed }
    if s.phase = .idle ∧ s.heard.isSome then asked next else (next, [])
  | .ownStart =>
    if s.phase = .idle then ({ s with phase := .erasing none }, []) else (s, [])
  | .ownEnd i msg =>
    if s.phase = .idle then (s, []) else ownEnd s i msg
  | .ownFailed msg =>
    match s.phase with
    | .idle => (s, [])
    | .erasing refused =>
      let next := { s with phase := .idle }
      if s.heard.isSome then asked next [] [.sayOutcome msg]
      else (next, (if refused.isSome then [.rereadRefused] else []) ++ [.sayOutcome msg])
  | .refused i =>
    match s.phase with
    | .erasing none => ({ s with phase := .erasing (some i) }, [])
    | .erasing (some _) => (s, [])
    | .idle =>
      let next := { s with said := add s.said i }
      let alert := if i ∈ s.said then [] else [Effect.alertRefused]
      if s.heard.isSome then asked next alert else (next, alert)
  | .readFailed id =>
    match s.heard with
    | some (i, .reading n) | some (i, .retrying n) =>
      if n = id then ({ s with heard := some (i, .failed) }, []) else (s, [])
    | _ => (s, [])

def run (s : State) (events : List Event) :=
  events.foldl (fun t e => (transition t e).1) s

-- Only epochs order erases. The displayed epoch cannot fall across any suffix.
theorem epoch (s : State) (events : List Event) :
    s.shown.1 ≤ (run s events).shown.1 := by
  induction events generalizing s with
  | nil => exact Int.le_refl _
  | cons e es ih =>
    apply Int.le_trans _ (ih (transition s e).1)
    cases e <;> simp only [transition, ownEnd, asked, display] <;>
      (repeat' split) <;> simp_all [replaces]

-- Within one epoch the latest accepted read wins, even with an earlier stamp.
theorem latest (s : State) (i : Identity) (idle : s.phase = .idle)
    (same : i.1 = s.shown.1) : (transition s (.read i)).1.shown = i := by
  by_cases h : i = s.shown <;> simp [transition, idle, replaces, h, same, display] <;> split <;> rfl

-- The first loaded event fixes save eligibility until reload.
def first : List Event → FirstRead
  | [] => .pending
  | .loaded b :: _ => if b then .shown else .failed
  | _ :: es => first es

theorem saveGate (i : Identity) (events : List Event) :
    saves (run (initial i) events) = decide (first events = .shown) := by
  suffices ∀ s, (run s events).read = if s.read = .pending then first events else s.read by
    simp [saves, this, initial]
  induction events with
  | nil => intro s; simp [run, first]
  | cons e es ih =>
    intro s
    change (run (transition s e).1 es).read = _
    rw [ih]
    have h : (transition s e).1.read = match e with
        | .loaded b => if s.read = .pending then (if b then .shown else .failed) else s.read
        | _ => s.read := by
      cases e <;> simp only [transition, ownEnd, asked, display] <;>
        (repeat' split) <;> simp_all
    rw [h]
    cases e <;> simp [first] <;> (repeat' split) <;> simp_all

-- An unchanged identity ends Delete without forgetting, counting or changing the display.
theorem ownFailed (s : State) (msg : String) :
    let (t, effects) := transition s (.ownFailed msg)
    t.shown = s.shown ∧ t.shownBy = s.shownBy ∧ t.pending = s.pending ∧ t.counted = s.counted ∧
    Effect.forget ∉ effects ∧ Effect.countRemoteChange ∉ effects := by
  simp only [transition, asked]
  (repeat' split) <;> simp

-- US-16 AC7. Only an idle read or an active Delete ending releases a hidden record.
def releases (s : State) : Event → Prop
  | .read _ => s.phase = .idle
  | .ownEnd _ _ => s.phase ≠ .idle
  | _ => False

theorem hidden (s : State) (e : Event) (h : unreachable s) :
    unreachable (transition s e).1 = true ↔ ¬ releases s e := by
  simp [unreachable, saves] at h
  obtain ⟨shown, h⟩ := h
  split at h <;> try contradiction
  all_goals
    rename_i he
    cases e <;> simp [transition, releases, unreachable, saves, shown, he, arrive, asked,
      display, ownEnd] <;> (repeat' split) <;> simp_all

-- US-16 AC2g / AC7. A matching failure hides immediately after first show.
theorem failedRead (s : State) (i : Identity) (n : Nat) (shown : s.read = .shown)
    (waiting : s.heard = some (i, .reading n) ∨ s.heard = some (i, .retrying n)) :
    unreachable (transition s (.readFailed n)).1 = true := by
  rcases waiting with h | h <;> simp [transition, h, unreachable, saves, shown]

-- Every idle refusal with a heard erase retries, alerting first only if unsaid.
theorem retry (s : State) (i : Identity) (idle : s.phase = .idle) (heard : s.heard.isSome) :
    (transition s (.refused i)).2 =
      (if i ∈ s.said then [] else [.alertRefused]) ++ [.read (s.reads + 1)] ∧
    i ∈ (transition s (.refused i)).1.said := by
  by_cases h : i ∈ s.said <;> simp [transition, idle, heard, asked, add, h]

def Ready (s : State) : Prop :=
  ∀ i, s.pending = some i → i = s.shown ∧ s.shownBy = .remote ∧ i ∉ s.counted

-- A pending commit always refers to an uncounted remote display.
theorem readyStep (s : State) (e : Event) (h : Ready s) : Ready (transition s e).1 := by
  intro i
  cases e <;> simp only [transition, ownEnd, asked, display] <;>
    (repeat' split) <;> first | exact h i | simp_all
  all_goals rintro rfl; assumption

def logCount (s : State) (e : Event) : List Identity :=
  (transition s e).2.filterMap fun fx => if fx = .countRemoteChange then some s.shown else none

-- Count once per remote identity on commit, including across intervening displays.
theorem countStep (s : State) (e : Event) (h : Ready s) :
    (transition s e).1.counted = logCount s e ++ s.counted ∧
    (s.counted.Nodup → (transition s e).1.counted.Nodup) ∧
    (logCount s e ≠ [] → e = .committed s.shown ∧ s.shownBy = .remote) := by
  cases e <;> simp only [logCount, transition, ownEnd, asked, display] <;>
    (repeat' split) <;> simp_all [add, Ready]
  obtain ⟨rfl, _, fresh⟩ := h
  simp_all

def counts (s : State) : List Event → List Identity
  | [] => []
  | e :: es => counts (transition s e).1 es ++ logCount s e

-- The commit effects in every history from initial have distinct identities.
theorem once (i : Identity) (events : List Event) : (counts (initial i) events).Nodup := by
  suffices ∀ s, Ready s → s.counted.Nodup →
      (counts s events ++ s.counted).Nodup by
    simpa [initial] using this (initial i) (by simp [Ready, initial]) (by simp [initial])
  induction events with
  | nil => simp [counts]
  | cons e es ih =>
    intro s h nd
    obtain ⟨eq, keep, _⟩ := countStep s e h
    rw [counts, List.append_assoc, ← eq]
    exact ih _ (readyStep s e h) (keep nd)

-- An arrival keeps the higher heard epoch and takes the new stamp on ties.
theorem heardEpoch (s : State) (i j : Identity) (r : Reach) (h : s.heard = some (j, r)) :
    (transition s (.arrived i)).1.heard.map Prod.fst =
      some (if i.1 < j.1 then j else i) := by
  simp [transition, arrive, h, asked]
  split <;> simp

def waiting : State → List Event → Prop
  | _, [] => True
  | s, e :: es => ¬ releases s e ∧ waiting (transition s e).1 es

-- AC7 across any number of retries, including reads ignored during Delete.
theorem throughRetries (s : State) (events : List Event) (h : unreachable s)
    (w : waiting s events) : unreachable (run s events) = true := by
  induction events generalizing s with
  | nil => exact h
  | cons e es ih => exact ih _ ((hidden s e h).mpr w.1) w.2

-- A refusal alert spends its identity for the rest of this session.
theorem saidOnce (s : State) (i : Identity) (events : List Event) (h : i ∈ s.said) :
    Effect.alertRefused ∉ (transition (run s events) (.refused i)).2 := by
  induction events generalizing s with
  | nil =>
    change Effect.alertRefused ∉ (transition s (.refused i)).2
    simp [transition, h, asked]
    (repeat' split) <;> simp
  | cons e es ih =>
    apply ih (transition s e).1
    cases e <;> simp only [transition, ownEnd, asked, display, add] <;>
      (repeat' split) <;> simp [h]

structure Input where
  start : Identity
  events : Array Event
  deriving FromJson

def answer (x : Input) : Array Json := Id.run do
  let mut s := initial x.start
  let mut out := #[]
  for e in x.events do
    let (t, effects) := transition s e
    out := out.push (Json.arr #[toJson t, toJson (unreachable t), toJson (saves t), toJson effects])
    s := t
  return out

def main : IO Unit := do
  let input ← IO.getStdin
  repeat
    let line ← input.getLine
    if line.isEmpty then break
    let x ← IO.ofExcept (Json.parse line >>= fromJson? (α := Input))
    IO.println (toJson (answer x)).compress
