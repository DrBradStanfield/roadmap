import Lean
open Lean

-- crisisHalves: intern reading and pair keys. high is the corresponding
-- isBpCrisis threshold comparison, half is 1 for top, 2 for bottom.
structure ImportInfo where
  reading : Nat
  pair : Nat
  half : Nat
  high : Bool
  deriving FromJson, Inhabited

-- FileMeasurement, indexed by id in cmpStr order. Status lives in Copy.rows.
structure Row where
  root : Nat
  slot : Nat
  created : Nat
  correctsId : Option Nat
  source : Option ImportInfo
  deriving FromJson

structure Catalog where
  ids : List Nat
  row : Nat → Row

inductive Status where
  | absent | active | error
  deriving DecidableEq, Repr
open Status

abbrev Rows := Nat → Status

-- mergeErasedRows: encode a missing list by start = epoch + 1.
-- laterErase: zero means no timestamp, real instants are positive.
structure Gate where
  epoch : Nat
  start : Nat
  stamp : Nat
  deriving FromJson, ToJson, DecidableEq

structure Copy where
  rows : Rows
  listed : Nat → Bool
  gate : Gate
  clock : Nat

-- mergeFiles / listsThisEpoch / laterErase
def combine (a b : Gate) : Gate :=
  if a.epoch > b.epoch then a else if b.epoch > a.epoch then b else
  ⟨max a.epoch b.epoch, max a.start b.start,
   if a.start > a.epoch ∧ b.start ≤ b.epoch then a.stamp
   else if b.start > b.epoch ∧ a.start ≤ a.epoch then b.stamp
   else max a.stamp b.stamp⟩

-- rowsSince, for CREATED_STAMPS
def admits (a b : Gate) (r : Row) : Bool :=
  decide (a.epoch ≥ b.epoch ∨ a.epoch + 1 ≥ b.start ∨
    (0 < b.stamp ∧ b.stamp ≤ r.created))

-- unionSlotRows
def union : Status → Status → Status
  | error, _ | _, error => error
  | active, _ | _, active => active
  | _, _ => absent

-- mergeFiles / withoutListed
def takeRow (d : Catalog) (a b : Copy) (i : Nat) : Status :=
  if admits a.gate b.gate (d.row i) then a.rows i else absent

def pool (d : Catalog) (a b : Copy) : Rows := fun i =>
  if a.listed (d.row i).root || b.listed (d.row i).root then absent
  else union (takeRow d a b i) (takeRow d b a i)

-- crisisHalves, including corrections to another copy of an import
def eligible (d : Catalog) (p : Rows) (i : Nat) : Bool :=
  let src := (d.row i).source
  p i == active && src.isSome && !(d.ids.any fun j =>
    p j != absent && (d.row j).source.map (·.reading) == src.map (·.reading) &&
    d.ids.any fun k => p k != absent && (d.row k).source.isNone &&
      (d.row k).correctsId == some j)

def crisis (d : Catalog) (p : Rows) (i : Nat) : Bool :=
  let info := fun j => (d.row j).source.getD default
  d.ids.any fun t =>
    (info t).half == 1 && eligible d p t &&
    match d.ids.reverse.find? (fun b => (info b).half == 2 &&
      (info b).pair == (info t).pair && eligible d p b) with
    | none => false
    | some b => (i == t || i == b) && ((info t).high || (info b).high)

-- dayValueRank
def rank (d : Catalog) (p : Rows) (i : Nat) : Nat :=
  if (d.row i).source.isNone then 1 else if crisis d p i then 2 else 0

-- mergeSlotted / rowIsNewer
def beats (d : Catalog) (p : Rows) (j i : Nat) : Bool :=
  let a := d.row j
  let b := d.row i
  decide (a.slot = b.slot ∧ (rank d p j > rank d p i ∨
    (rank d p j = rank d p i ∧ (a.created > b.created ∨ (a.created = b.created ∧ j > i)))))

def blocked (d : Catalog) (p : Rows) (i : Nat) : Bool :=
  d.ids.any fun j => p j == active && beats d p j i

def settle (d : Catalog) (p : Rows) : Rows := fun i =>
  if p i == active && blocked d p i then error else p i

-- nextLamport
def tick (a b : Nat) := min (max a b + 1) 1000000000000

-- mergeFiles
def merge (d : Catalog) (a b : Copy) : Copy :=
  ⟨settle d (pool d a b), fun k => a.listed k || b.listed k,
   combine a.gate b.gate, tick a.clock b.clock⟩

theorem gateComm (a b : Gate) : combine a b = combine b a := by
  unfold combine
  (repeat' split) <;> first | rfl | omega | simp [Nat.max_comm]

theorem comm (d : Catalog) (a b : Copy) : merge d a b = merge d b a := by
  have h : pool d a b = pool d b a := by
    funext i
    simp only [pool, Bool.or_comm (b.listed _)]
    cases takeRow d a b i <;> cases takeRow d b a i <;> rfl
  simp [merge, h, gateComm a.gate b.gate, tick, Nat.max_comm a.clock, Bool.or_comm]

theorem epoch (d : Catalog) (a b : Copy) :
    (merge d a b).gate.epoch = max a.gate.epoch b.gate.epoch := by
  simp only [merge, combine]
  (repeat' split) <;> first | rfl | omega

theorem retained (d : Catalog) (a b : Copy) (i : Nat) :
    (merge d a b).rows i ≠ absent ↔
      (a.listed (d.row i).root || b.listed (d.row i).root) = false ∧
      (takeRow d a b i ≠ absent ∨ takeRow d b a i ≠ absent) := by
  have h (p : Rows) : settle d p i ≠ absent ↔ p i ≠ absent := by
    cases e : p i <;> simp [settle, e] <;> split <;> decide
  rw [show (merge d a b).rows = settle d (pool d a b) from rfl, h]
  unfold pool
  cases (a.listed (d.row i).root || b.listed (d.row i).root) <;>
    cases takeRow d a b i <;> cases takeRow d b a i <;> decide

theorem erased (d : Catalog) (a b : Copy) (i : Nat)
    (h : (a.listed (d.row i).root || b.listed (d.row i).root) = true) :
    (merge d a b).rows i = absent := by simp [merge, settle, pool, h]

theorem marked (d : Catalog) (a b : Copy) (i : Nat)
    (h : a.rows i = error) (ok : admits a.gate b.gate (d.row i)) :
    (merge d a b).rows i ≠ active := by
  simp only [merge, settle, pool, takeRow, h, ok, ite_true]
  (repeat' split) <;> simp_all [union]

def Unique (d : Catalog) (p : Rows) : Prop :=
  ∀ i j, p i = active → p j = active → (d.row i).slot = (d.row j).slot → i = j

theorem live (d : Catalog) (p : Rows) (i : Nat) :
    settle d p i = active ↔ p i = active ∧ blocked d p i = false := by
  unfold settle
  cases p i <;> cases blocked d p i <;> decide

theorem unique (d : Catalog) (a b : Copy)
    (support : ∀ i, pool d a b i = active → i ∈ d.ids) :
    Unique d (merge d a b).rows := by
  intro i j hi hj same
  obtain ⟨ai, ni⟩ := (live d (pool d a b) i).mp hi
  obtain ⟨aj, nj⟩ := (live d (pool d a b) j).mp hj
  simp [blocked, List.any_eq_false] at ni nj
  have x := ni j (support j aj) aj
  have y := nj i (support i ai) ai
  simp [beats, same] at x y
  omega

-- mergeFiles returns the higher copy directly when rowsSince is empty.
theorem normalized (d : Catalog) (p : Rows) (u : Unique d p) :
    settle d p = p := by
  funext i
  by_cases hi : p i = active
  · rw [hi, live]
    refine ⟨hi, ?_⟩
    simp [blocked, List.any_eq_false]
    intro j _ hj
    by_cases hs : (d.row i).slot = (d.row j).slot
    · rw [u i j hi hj hs]
      simp [beats]
    · simp [beats, Ne.symm hs]
  · simp [settle, hi]

theorem self (d : Catalog) (a : Copy) (u : Unique d a.rows)
    (clean : ∀ i, a.rows i ≠ absent → a.listed (d.row i).root = false) :
    (merge d a a).rows = a.rows := by
  have h : pool d a a = a.rows := by
    funext i
    cases e : a.rows i
    · simp [pool, takeRow, admits, e, union]
    all_goals simp [pool, takeRow, admits, e, union, clean i (by simp [e])]
  change settle d (pool d a a) = _
  rw [h, normalized d a.rows u]

-- Compare the two candidate pools before either final slot election.
def Compatible (d : Catalog) (p q : Rows) : Prop :=
  ∀ i, (p i = absent ↔ q i = absent) ∧
    (p i = active → q i ≠ active → blocked d p i) ∧
    (q i = active → p i ≠ active → blocked d q i) ∧
    (p i = active → q i = active → blocked d p i = blocked d q i)

theorem election (d : Catalog) (p q : Rows) :
    settle d p = settle d q ↔ Compatible d p q := by
  rw [funext_iff]
  apply forall_congr'
  intro i
  unfold settle
  cases p i <;> cases q i <;> cases blocked d p i <;> cases blocked d q i <;> decide

theorem clocks (x y z : Nat) :
    tick (tick x y) z = tick x (tick y z) ↔
    (x = z ∨ y ≥ max x z ∨ max x (max y z) ≥ 999999999999) := by
  unfold tick
  by_cases h : max x (max y z) ≥ 999999999999
  · have l : 1000000000000 ≤ max (min (max x y + 1) 1000000000000) z + 1 := by omega
    have r : 1000000000000 ≤ max x (min (max y z + 1) 1000000000000) + 1 := by omega
    rw [Nat.min_eq_right l, Nat.min_eq_right r]
    simp [h]
  · have l : max x y + 1 ≤ 1000000000000 := by omega
    have r : max y z + 1 ≤ 1000000000000 := by omega
    rw [Nat.min_eq_left l, Nat.min_eq_left r]
    rw [Nat.min_eq_left (by omega), Nat.min_eq_left (by omega)]
    omega

theorem gateEpoch (a b : Gate) : (combine a b).epoch = max a.epoch b.epoch := by
  unfold combine
  split
  · omega
  split
  · omega
  rfl

theorem top (a b : Gate) (h : a.epoch > b.epoch) : combine a b = a := by
  simp [combine, h]

theorem low (a b : Gate) (h : b.epoch > a.epoch) : combine a b = b := by
  rw [gateComm, top b a h]

theorem gateAssoc (a b c : Gate) :
    combine (combine a b) c = combine a (combine b c) := by
  by_cases h : a.epoch > b.epoch
  · rw [top a b h]
    by_cases k : c.epoch > b.epoch
    · rw [low b c k]
    rw [top a (combine b c) (by rw [gateEpoch]; omega), top a c (by omega)]
  by_cases k : c.epoch > b.epoch
  · rw [low b c k, low (combine a b) c (by rw [gateEpoch]; omega), low a c (by omega)]
  by_cases l : a.epoch < b.epoch
  · rw [low a b l, low a (combine b c) (by rw [gateEpoch]; omega)]
  by_cases m : c.epoch < b.epoch
  · rw [top b c m, top (combine a b) c (by rw [gateEpoch]; omega)]
  have x : a.epoch = b.epoch := by omega
  have y : c.epoch = b.epoch := by omega
  simp [combine, x, y, Nat.max_assoc]
  (repeat' split) <;> first | rfl | omega

theorem grouping (d : Catalog) (a b c : Copy) :
    merge d (merge d a b) c = merge d a (merge d b c) ↔
    Compatible d (pool d (merge d a b) c) (pool d a (merge d b c)) ∧
    (a.clock = c.clock ∨ b.clock ≥ max a.clock c.clock ∨
      max a.clock (max b.clock c.clock) ≥ 999999999999) := by
  rw [← election]
  simp only [merge, Copy.mk.injEq, Bool.or_assoc, true_and]
  rw [clocks, gateAssoc, and_iff_right rfl]

structure Snapshot where
  states : Array Nat
  erased : Array Nat
  gate : Gate
  clock : Nat
  deriving FromJson, ToJson

structure Input where
  catalog : Array Row
  roots : Nat
  left : Snapshot
  right : Snapshot
  deriving FromJson

def Snapshot.read (s : Snapshot) : Copy :=
  ⟨fun i => match s.states[i]? with
    | some 1 => active
    | some 2 => error
    | _ => absent,
   s.erased.contains, s.gate, s.clock⟩

def answer (x : Input) : Snapshot :=
  let ids := List.range x.catalog.size
  let d : Catalog := ⟨ids, fun i => x.catalog[i]?.getD ⟨0,0,0,none,none⟩⟩
  let m := merge d x.left.read x.right.read
  let states := ids.map fun i => match m.rows i with
    | absent => 0
    | active => 1
    | error => 2
  ⟨states.toArray, ((List.range x.roots).filter m.listed).toArray, m.gate, m.clock⟩

def main : IO Unit := do
  let input ← IO.getStdin
  repeat
    let line ← input.getLine
    if line.isEmpty then break
    let x ← IO.ofExcept (Json.parse line >>= fromJson? (α := Input))
    IO.println (toJson (answer x)).compress
