example : ∀ (d : Doc) (g : File) (script : Script) (n : Nat) (r : Risk) (s : Store),
    Valid d g n r (run d g script n r s) := @attempts

example : ∀ (d : Doc) (g : File) (script : Script) (s : Store),
    (run d g script 5 .clean s).writes.length ≤ 5 := @bounded

example : ∀ {d : Doc} {g : File} {r : Risk} {ws : List Entry} {out : Result}
    (_h : History d g r ws out), ∀ w ∈ ws, Based d g w.1 := @merged

example : ∀ {d : Doc} {g : File} {r : Risk} {ws : List Entry} {out : Result}
    (_h : History d g r ws out) (q : Request) (_lost : (q, .uncertain) ∈ ws),
    out = .failed .unclear := @unclear

example : ∀ {d : Doc} {g : File} {r : Risk} {ws : List Entry} {out : Result}
    (_h : History d g r ws out) (f : Failure) (_failed : out = .failed f)
    (_sure : f ≠ .unclear), r = .clean ∧ ∀ w ∈ ws, w.2 = .rejected := @refused

example : ∀ {d : Doc} {g : File} {r : Risk} {ws : List Entry} {out : Result}
    (_h : History d g r ws out) (a : Store) (i : Nat) (v : Option File)
    (_ok : out = .saved a.file a.rev i v),
    (∃ q, ws.getLast? = some (q, .landed a) ∧ Based d g q) ∧
    (if d.verify then ∃ f, v = some f ∧ intact d g a.file f else v = none) := @saved

example : ∀ (d : Doc) (g a f : File) (_h : intact d g a f),
    a.clock ≤ f.clock ∧ (∀ i ∈ a.rows, i ∈ f.rows) ∧ d.lost a f = false ∧
    (f = a ∨ d.holds f g a) := @verified

example : ∀ {d : Doc} {g : File} {r : Risk} {ws : List Entry} {out : Result}
    (_h : History d g r ws out) (a : Store) (i row : Nat) (seen : File)
    (_ok : out = .saved a.file a.rev i (some seen)) (_check : d.verify)
    (admitted unlisted : File → Prop)
    (_retained : ∀ b, unlisted b → admitted b → row ∈ g.rows → row ∈ (d.merge g b).rows)
    (_localRow : row ∈ g.rows)
    (_eligible : ∀ q, ws.getLast? = some (q, .landed a) →
      a.file = q.body ∧ unlisted q.base.file ∧ admitted q.base.file),
    row ∈ a.file.rows ∧ row ∈ seen.rows := @change

example : ∀ {r : Risk} (d : Doc) (g : File) (script : Script) (s : Store) (n : Nat)
    (_h : (script (4 - n) s).read = .conflict),
    load s .conflict = .error .conflict ∧
    run d g script (n+1) r s =
      run d g script n r ((script (4 - n) s).before.getD s) := @readConflict

example : ∀ {r : Risk} (d : Doc) (g : File) (i : Nat) (q : Request) (t : Turn)
    (_h : response q t = .conflict),
    transition d g i r q t = (.rejected, .retry r (t.gap.getD (t.race.getD q.base))) := @writeConflict

example : ∀ {r : Risk} (d : Doc) (g : File) (i : Nat) (q : Request) (t : Turn)
    (_moved : (t.race.getD q.base).rev ≠ q.version),
    (transition d g i r q t).1 = .rejected := @stale

example : ∀ {r : Risk} (d : Doc) (g : File) (i : Nat) (q : Request) (t : Turn)
    (_h : response q t = .lost ∨ response q t = .unknown),
    ∃ s, transition d g i r q t = (.uncertain, .stop ⟨.failed .unclear, s, []⟩) := @lostAnswer

example : ∀ (d : Doc) (g : File) (i : Nat) (a : Store) (t : Turn)
    (_enabled : d.verify) (_read : t.check = .ok)
    (_lost : intact d g a.file (t.after.getD a).file = false),
    verify d g i a t = .retry .possible (t.after.getD a) := @lostUpdate

example : ∀ {r : Risk} (d : Doc) (g : File) (script : Script) (n : Nat) (s b : Store)
    (t : Turn) (_turn : script (4 - n) s = t)
    (_read : load (t.before.getD s) t.read = .ok b),
    (run d g script (n+1) r s).writes.head?.map Prod.fst =
      some ⟨b, b.rev, d.merge g b.file⟩ := @fresh

example : ∀ {r : Risk} (d : Doc) (g : File) (script : Script) (n : Nat) (s b : Store)
    (t : Turn) (_turn : script (4 - n) s = t)
    (_read : load (t.before.getD s) t.read = .ok b)
    (_conflict : response ⟨b, b.rev, d.merge g b.file⟩ t = .conflict),
    let q : Request := ⟨b, b.rev, d.merge g b.file⟩
    let rest := run d g script n r (t.gap.getD (t.race.getD b))
    run d g script (n+1) r s = { rest with writes := (q, .rejected) :: rest.writes } := @retry
