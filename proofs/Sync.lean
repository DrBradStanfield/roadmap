import Lean
open Lean

structure File where
  clock : Nat
  rows : List Nat
  epoch : Nat
  field : Nat
  deriving FromJson, ToJson, DecidableEq, Inhabited

structure Doc where
  merge : File → File → File
  lost : File → File → Bool
  holds : File → File → File → Bool
  verify : Bool

structure Store where
  file : File
  rev : Nat
  deriving FromJson, ToJson

inductive Read where
  | ok | conflict | refused | unanswered | missing | invalid
  deriving FromJson

inductive Reply where
  | ok | conflict | refused | unanswered | lost | unknown | overwritten
  deriving FromJson

structure Turn where
  before : Option Store
  read : Read
  race : Option Store
  gap : Option Store
  reply : Reply
  written : Option File
  after : Option Store
  check : Read
  deriving FromJson

inductive Failure where
  | refused | unanswered | unclear | conflict
  deriving ToJson, DecidableEq

inductive Risk where
  | clean | possible

inductive Result where
  | failed (why : Failure)
  | saved (file : File) (version attempts : Nat) (verified : Option File)
  deriving ToJson

structure Request where
  base : Store
  version : Nat
  body : File
  deriving ToJson

inductive Effect where
  | rejected | uncertain | landed (actual : Store)
  deriving ToJson

abbrev Entry := Request × Effect

structure Report where
  result : Result
  store : Store
  writes : List Entry := []
  deriving ToJson

def load (s : Store) : Read → Except Failure Store
  | .ok => .ok s
  | .missing => .ok ⟨default, 0⟩
  | .conflict => .error .conflict
  | .refused => .error .refused
  | .unanswered => .error .unanswered
  | .invalid => .error .refused

def failSave (r : Risk) (s : Store) (f : Failure) : Report :=
  ⟨.failed (match r with | .clean => f | .possible => .unclear), s, []⟩

def intact (d : Doc) (original expected seen : File) : Bool :=
  decide (seen.clock ≥ expected.clock) && expected.rows.all seen.rows.contains &&
    !d.lost expected seen && (seen == expected || d.holds seen original expected)

inductive Decision where
  | retry (risk : Risk) (store : Store)
  | stop (report : Report)

def verify (d : Doc) (g : File) (i : Nat) (a : Store) (t : Turn) : Decision :=
  if !d.verify then .stop ⟨.saved a.file a.rev i none, a, []⟩ else
  let s := t.after.getD a
  match t.check with
  | .ok => if intact d g a.file s.file then .stop ⟨.saved a.file a.rev i (some s.file), s, []⟩
           else .retry .possible s
  | .conflict => .retry .possible s
  | .missing => .stop (failSave .possible ⟨default, 0⟩ .unclear)
  | _ => .stop (failSave .possible s .unclear)

-- A replacement after the revision check can still race an unconditional upload.
def response (q : Request) (t : Turn) :=
  if (t.race.getD q.base).rev = q.version then t.reply else Reply.conflict

def transition (d : Doc) (g : File) (i : Nat) (r : Risk) (q : Request) (t : Turn) :
    Effect × Decision :=
  let s := t.gap.getD (t.race.getD q.base)
  let a : Store := ⟨t.written.getD q.body, s.rev + 1⟩
  match response q t with
  | .refused => (.rejected, .stop (failSave r s .refused))
  | .unanswered => (.rejected, .stop (failSave r s .unanswered))
  | .conflict => (.rejected, .retry r s)
  | .unknown => (.uncertain, .stop (failSave r s .unclear))
  | .lost => (.uncertain, .stop (failSave r a .unclear))
  | .overwritten => (.landed a, .retry .possible (t.after.getD a))
  | .ok => (.landed a, verify d g i a t)

abbrev Script := Nat → Store → Turn

def run (d : Doc) (g : File) (script : Script) : Nat → Risk → Store → Report
  | 0, r, s => failSave r s .refused
  | n + 1, r, s =>
    let i := 4 - n
    let t := script i s
    let current := t.before.getD s
    match load current t.read with
    | .error .conflict => run d g script n r current
    | .error f => failSave r current f
    | .ok b =>
      let q : Request := ⟨b, b.rev, d.merge g b.file⟩
      let (e, step) := transition d g i r q t
      let rest := match step with
        | .retry risk store => run d g script n risk store
        | .stop report => report
      { rest with writes := (q, e) :: rest.writes }

def Based (d : Doc) (g : File) (q : Request) :=
  q.version = q.base.rev ∧ q.body = d.merge g q.base.file

inductive History (d : Doc) (g : File) : Risk → List Entry → Result → Prop where
  | failed (f) : History d g .clean [] (.failed f)
  | unclear : History d g .possible [] (.failed .unclear)
  | rejected {q r ws out} : Based d g q → History d g r ws out →
      History d g r ((q, .rejected) :: ws) out
  | unknown {q r} : Based d g q → History d g r [(q, .uncertain)] (.failed .unclear)
  | retry {q r a ws out} : Based d g q → History d g .possible ws out →
      History d g r ((q, .landed a) :: ws) out
  | done {q r a i v} : Based d g q →
      (if d.verify then ∃ f, v = some f ∧ intact d g a.file f else v = none) →
      History d g r [(q, .landed a)] (.saved a.file a.rev i v)

def Valid (d : Doc) (g : File) (n : Nat) (r : Risk) (p : Report) :=
  p.writes.length ≤ n ∧ History d g r p.writes p.result

-- US-10 AC4, AC4c, AC6a, AC16. Each retry spends one attempt and preserves prior risk.
theorem attempts (d : Doc) (g : File) (script : Script) (n : Nat) (r : Risk) (s : Store) :
    Valid d g n r (run d g script n r s) := by
  induction n generalizing r s with
  | zero => cases r <;> simp [run, Valid, failSave] <;> constructor
  | succ n ih =>
    rw [run]
    dsimp only
    generalize script (4 - n) s = t
    split
    · exact ⟨Nat.le.step (ih _ _).1, (ih _ _).2⟩
    · cases r <;> simp [Valid, failSave] <;> constructor
    · rename_i b _
      have base : Based d g ⟨b, b.rev, d.merge g b.file⟩ := ⟨rfl, rfl⟩
      simp only [transition, verify]
      cases response _ t <;> simp only
      case' ok =>
        cases hv : d.verify <;> simp only [Bool.not_false, Bool.not_true, Bool.false_eq_true, ite_true, ite_false]
        case' true =>
          cases hc : t.check <;> simp only
          case' ok =>
            generalize hi : intact _ _ _ _ = yes
            cases yes <;> simp only [Bool.false_eq_true, ite_true, ite_false]
      all_goals simp only [Valid, List.length_cons, Nat.succ_le_succ_iff, failSave]
      all_goals first
        | exact ⟨(ih _ _).1, .rejected base (ih _ _).2⟩
        | exact ⟨(ih _ _).1, .retry base (ih _ _).2⟩
        | exact ⟨Nat.zero_le _, .retry base .unclear⟩
        | exact ⟨Nat.zero_le _, .done base (by simp_all)⟩
        | cases r <;> exact ⟨Nat.zero_le _, .unknown base⟩
        | cases r <;> refine ⟨Nat.zero_le _, .rejected base ?_⟩ <;> constructor

variable {d : Doc} {g : File} {r : Risk} {ws : List Entry} {out : Result}

-- US-10 AC6a. At most five uploads to the adapter.
theorem bounded (d : Doc) (g : File) (script : Script) (s : Store) :
    (run d g script 5 .clean s).writes.length ≤ 5 :=
  (attempts d g script 5 .clean s).1

-- US-10 AC4. Even on retries the request uses the revision and merge of that read.
theorem merged (h : History d g r ws out) : ∀ w ∈ ws, Based d g w.1 := by
  induction h <;> simp_all <;> assumption

-- US-10 AC16. Losing the upload answer ends this save as uncertain.
theorem unclear (h : History d g r ws out) (q : Request) (lost : (q, .uncertain) ∈ ws) :
    out = .failed .unclear := by
  induction h <;> simp_all

-- US-10 AC6a, AC16. No definite failure after any write that might have landed.
theorem refused (h : History d g r ws out) (f : Failure) (failed : out = .failed f)
    (sure : f ≠ .unclear) : r = .clean ∧ ∀ w ∈ ws, w.2 = .rejected := by
  induction h <;> simp_all <;> grind

-- SaveResult.file and US-10 AC6a. The final upload landed and verification passed.
theorem saved (h : History d g r ws out) (a : Store) (i : Nat) (v : Option File)
    (ok : out = .saved a.file a.rev i v) :
    (∃ q, ws.getLast? = some (q, .landed a) ∧ Based d g q) ∧
    (if d.verify then ∃ f, v = some f ∧ intact d g a.file f else v = none) := by
  cases a
  induction h <;> simp_all
  case rejected | retry =>
    rename_i ih
    obtain ⟨⟨q, last, base⟩, _⟩ := ih
    refine ⟨q, ?_, base⟩
    rw [List.getLast?_cons_of_ne_nil] <;> grind
  case done =>
    obtain ⟨hf, hr, _, _⟩ := ok
    exact ⟨_, ⟨rfl, by rw [← hf, ← hr]⟩, by assumption⟩

-- US-10 AC6a. A verified read contains every expected row and passes both edit checks.
theorem verified (d : Doc) (g a f : File) (h : intact d g a f) :
    a.clock ≤ f.clock ∧ (∀ i ∈ a.rows, i ∈ f.rows) ∧ d.lost a f = false ∧
    (f = a ∨ d.holds f g a) := by
  simpa [intact, and_assoc] using h

-- US-10 AC4. Merge.retained restricted to one admitted, unlisted local row.
theorem change (h : History d g r ws out) (a : Store) (i row : Nat) (seen : File)
    (ok : out = .saved a.file a.rev i (some seen)) (check : d.verify)
    (admitted unlisted : File → Prop)
    (retained : ∀ b, unlisted b → admitted b → row ∈ g.rows → row ∈ (d.merge g b).rows)
    (localRow : row ∈ g.rows)
    (eligible : ∀ q, ws.getLast? = some (q, .landed a) →
      a.file = q.body ∧ unlisted q.base.file ∧ admitted q.base.file) :
    row ∈ a.file.rows ∧ row ∈ seen.rows := by
  obtain ⟨⟨q, last, _, body⟩, valid⟩ := saved h a i _ ok
  simp [check] at valid
  obtain ⟨same, clean, admit⟩ := eligible q last
  have present : row ∈ a.file.rows := by rw [same, body]; exact retained _ clean admit localRow
  exact ⟨present, (verified _ _ _ _ valid).2.1 row present⟩

-- US-10 AC4c. A load conflict escapes immediately. In save it spends one attempt.
theorem readConflict (d : Doc) (g : File) (script : Script) (s : Store) (n : Nat)
    (h : (script (4 - n) s).read = .conflict) :
    load s .conflict = .error .conflict ∧
    run d g script (n+1) r s =
      run d g script n r ((script (4 - n) s).before.getD s) := by
  simp [run, h, load]

-- US-10 AC4. A version conflict retries from the store at the failed write.
theorem writeConflict (d : Doc) (g : File) (i : Nat) (q : Request) (t : Turn)
    (h : response q t = .conflict) :
    transition d g i r q t = (.rejected, .retry r (t.gap.getD (t.race.getD q.base))) := by
  simp [transition, h]

-- US-10 AC4. A moved revision at the adapter check cannot land this request.
theorem stale (d : Doc) (g : File) (i : Nat) (q : Request) (t : Turn)
    (moved : (t.race.getD q.base).rev ≠ q.version) :
    (transition d g i r q t).1 = .rejected := by
  simp [transition, response, moved]

-- US-10 AC16. Either physical outcome of a lost answer stops the loop.
theorem lostAnswer (d : Doc) (g : File) (i : Nat) (q : Request) (t : Turn)
    (h : response q t = .lost ∨ response q t = .unknown) :
    ∃ s, transition d g i r q t = (.uncertain, .stop ⟨.failed .unclear, s, []⟩) := by
  rcases h with h | h <;> cases r <;> simp [transition, h, failSave]

-- US-10 AC6a. A failed comparison retries with the risk of a landed write.
theorem lostUpdate (d : Doc) (g : File) (i : Nat) (a : Store) (t : Turn)
    (enabled : d.verify) (read : t.check = .ok)
    (lost : intact d g a.file (t.after.getD a).file = false) :
    verify d g i a t = .retry .possible (t.after.getD a) := by
  simp [verify, enabled, read, lost]

-- US-10 AC4. Every successful base read, including a retry, sets the next request.
theorem fresh (d : Doc) (g : File) (script : Script) (n : Nat) (s b : Store)
    (t : Turn) (turn : script (4 - n) s = t)
    (read : load (t.before.getD s) t.read = .ok b) :
    (run d g script (n+1) r s).writes.head?.map Prod.fst =
      some ⟨b, b.rev, d.merge g b.file⟩ := by
  rw [run]
  simp only [turn, read]
  rfl

-- US-10 AC4. After a conflict the suffix is a fresh save attempt with one less try.
theorem retry (d : Doc) (g : File) (script : Script) (n : Nat) (s b : Store)
    (t : Turn) (turn : script (4 - n) s = t)
    (read : load (t.before.getD s) t.read = .ok b)
    (conflict : response ⟨b, b.rev, d.merge g b.file⟩ t = .conflict) :
    let q : Request := ⟨b, b.rev, d.merge g b.file⟩
    let rest := run d g script n r (t.gap.getD (t.race.getD b))
    run d g script (n+1) r s = { rest with writes := (q, .rejected) :: rest.writes } := by
  rw [run]
  simp only [turn, read, transition, conflict]

structure Input where
  start : Store
  opening : Read
  turns : Array Turn
  verify : Bool
  deriving FromJson

-- The comparison document has append-only ids and two ordered fields.
def exampleDoc (verify : Bool) : Doc where
  merge a b := ⟨max a.clock b.clock + 1, ((a.rows ++ b.rows).eraseDups).mergeSort,
    max a.epoch b.epoch, max a.field b.field⟩
  lost a b := decide (b.epoch < a.epoch)
  holds b g _ := decide (g.field ≤ b.field)
  verify := verify

def answer (x : Input) : Report :=
  match load x.start x.opening with
  | .error f => failSave .clean x.start f
  | .ok s =>
    let g := { s.file with rows := s.file.rows ++ [9], field := s.file.field + 1 }
    let script : Script := fun i _ => x.turns[i]?.getD
      ⟨none, .refused, none, none, .refused, none, none, .refused⟩
    run (exampleDoc x.verify) g script 5 .clean s

def main : IO Unit := do
  let input ← IO.getStdin
  repeat
    let line ← input.getLine
    if line.isEmpty then break
    let x ← IO.ofExcept (Json.parse line >>= fromJson? (α := Input))
    IO.println (toJson (answer x)).compress
