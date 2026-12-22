\set ON_ERROR_STOP on
INSERT INTO users(id,email,name) VALUES ('11111111-1111-1111-1111-111111111111','a@x.com','A'),('22222222-2222-2222-2222-222222222222','b@x.com','B');
INSERT INTO trips(id,owner_id,name) VALUES ('a1111111-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','T1'),('b2222222-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','T2');
INSERT INTO trip_members(id,trip_id,user_id,display_name,role) VALUES
 ('c1000000-0000-0000-0000-000000000001','a1111111-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','A','owner'),
 ('c1000000-0000-0000-0000-000000000002','a1111111-0000-0000-0000-000000000001',NULL,'Guest','guest'),
 ('c2000000-0000-0000-0000-000000000003','b2222222-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','B','owner');

-- 1 valid expense with splits commits
BEGIN;
INSERT INTO expenses(id,trip_id,paid_by,title,currency,amount_minor,base_amount_minor,created_by) VALUES ('e0000000-0000-0000-0000-000000000001','a1111111-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','Dinner','INR',100,100,'c1000000-0000-0000-0000-000000000001');
INSERT INTO expense_splits(trip_id,expense_id,member_id,share_minor,base_share_minor) VALUES
 ('a1111111-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001',50,50),
 ('a1111111-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000002',50,50);
COMMIT;
SELECT 'PASS 1 valid expense committed' WHERE (SELECT count(*) FROM expenses)=1;

DO $$ BEGIN
  BEGIN
    INSERT INTO expenses(id,trip_id,paid_by,title,currency,amount_minor,base_amount_minor,created_by) VALUES ('e0000000-0000-0000-0000-000000000002','a1111111-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','NoSplits','INR',100,100,'c1000000-0000-0000-0000-000000000001');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE NOTICE 'FAIL 2 expense with no splits accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS 2 expense with no splits rejected'; END;
  BEGIN
    INSERT INTO expenses(id,trip_id,paid_by,title,currency,amount_minor,base_amount_minor,created_by) VALUES ('e0000000-0000-0000-0000-000000000003','a1111111-0000-0000-0000-000000000001','c2000000-0000-0000-0000-000000000003','CrossTrip','INR',100,100,'c1000000-0000-0000-0000-000000000001');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE NOTICE 'FAIL 3 cross-trip payer accepted';
  EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'PASS 3 cross-trip payer rejected'; END;
  BEGIN
    INSERT INTO expenses(id,trip_id,paid_by,title,currency,amount_minor,base_amount_minor,created_by) VALUES ('e0000000-0000-0000-0000-000000000004','a1111111-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','BadSum','INR',100,100,'c1000000-0000-0000-0000-000000000001');
    INSERT INTO expense_splits(trip_id,expense_id,member_id,share_minor,base_share_minor) VALUES ('a1111111-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000004','c1000000-0000-0000-0000-000000000001',60,60);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE NOTICE 'FAIL 4 splits that do not add up accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS 4 bad split sum rejected'; END;
  BEGIN
    INSERT INTO expense_splits(trip_id,expense_id,member_id,share_minor,base_share_minor) VALUES ('a1111111-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','c2000000-0000-0000-0000-000000000003',0,0);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE NOTICE 'FAIL 5 split to other trip member accepted';
  EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'PASS 5 cross-trip split rejected'; END;
  BEGIN
    UPDATE expenses SET amount_minor = 200, base_amount_minor = 200 WHERE id='e0000000-0000-0000-0000-000000000001';
    RAISE NOTICE 'FAIL 6 amount edit accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS 6 amount edit rejected'; END;
  BEGIN
    DELETE FROM expense_splits WHERE expense_id='e0000000-0000-0000-0000-000000000001';
    RAISE NOTICE 'FAIL 7 split delete accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS 7 split delete rejected'; END;
  UPDATE expenses SET voided_at = now(), voided_by='c1000000-0000-0000-0000-000000000001' WHERE id='e0000000-0000-0000-0000-000000000001';
  RAISE NOTICE 'PASS 8 void allowed';
  BEGIN
    UPDATE expenses SET voided_at=NULL, voided_by=NULL WHERE id='e0000000-0000-0000-0000-000000000001';
    RAISE NOTICE 'FAIL 8b a voided expense was restored';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS 8b void is final'; END;
END $$;
SELECT 'PASS 9 balances net to zero' WHERE (SELECT sum(net_base_minor) FROM member_balances WHERE trip_id='a1111111-0000-0000-0000-000000000001') = 0;
SELECT 'FAIL 9 balances do not net to zero' WHERE (SELECT coalesce(sum(net_base_minor),0) FROM member_balances WHERE trip_id='a1111111-0000-0000-0000-000000000001') <> 0;

-- cascade from deleting a trip still works despite append-only triggers
DELETE FROM trips WHERE id='a1111111-0000-0000-0000-000000000001';
SELECT 'PASS 10 trip delete cascades' WHERE (SELECT count(*) FROM expense_splits)=0;

-- user erasure: member row survives with user_id NULL
UPDATE trips SET owner_id=NULL WHERE id='b2222222-0000-0000-0000-000000000002';
DELETE FROM users WHERE id='22222222-2222-2222-2222-222222222222';
SELECT 'PASS 11 user erased, member kept' WHERE EXISTS (SELECT 1 FROM trip_members WHERE id='c2000000-0000-0000-0000-000000000003' AND user_id IS NULL);
SELECT 'FAIL 11 member row lost on user erasure' WHERE NOT EXISTS (SELECT 1 FROM trip_members WHERE id='c2000000-0000-0000-0000-000000000003' AND user_id IS NULL);
