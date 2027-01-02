example : ∀ (a b : Gate), combine a b = combine b a := @gateComm

example : ∀ (d : Catalog) (a b : Copy), merge d a b = merge d b a := @comm

example : ∀ (d : Catalog) (a b : Copy),
    (merge d a b).gate.epoch = max a.gate.epoch b.gate.epoch := @epoch

example : ∀ (d : Catalog) (a b : Copy) (i : Nat),
    (merge d a b).rows i ≠ absent ↔
      (a.listed (d.row i).root || b.listed (d.row i).root) = false ∧
      (takeRow d a b i ≠ absent ∨ takeRow d b a i ≠ absent) := @retained

example : ∀ (d : Catalog) (a b : Copy) (i : Nat)
    (_h : (a.listed (d.row i).root || b.listed (d.row i).root) = true),
    (merge d a b).rows i = absent := @erased

example : ∀ (d : Catalog) (a b : Copy) (i : Nat)
    (_h : a.rows i = error) (_ok : admits a.gate b.gate (d.row i)),
    (merge d a b).rows i ≠ active := @marked

example : ∀ (d : Catalog) (p : Rows) (i : Nat),
    settle d p i = active ↔ p i = active ∧ blocked d p i = false := @live

example : ∀ (d : Catalog) (a b : Copy)
    (_support : ∀ i, pool d a b i = active → i ∈ d.ids),
    Unique d (merge d a b).rows := @unique

example : ∀ (d : Catalog) (p : Rows) (_u : Unique d p),
    settle d p = p := @normalized

example : ∀ (d : Catalog) (a : Copy) (_u : Unique d a.rows)
    (_clean : ∀ i, a.rows i ≠ absent → a.listed (d.row i).root = false),
    (merge d a a).rows = a.rows := @self
