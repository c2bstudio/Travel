\set ON_ERROR_STOP on
INSERT INTO users(id,email,name) VALUES ('11111111-1111-1111-1111-111111111111','a@x.com','A'),('22222222-2222-2222-2222-222222222222','b@x.com','B');
INSERT INTO trips(id,owner_id,name) VALUES ('a1111111-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','T1');
INSERT INTO trip_members(id,trip_id,user_id,display_name,role) VALUES ('c1000000-0000-0000-0000-000000000001','a1111111-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','A','owner');
BEGIN;
INSERT INTO expenses(id,trip_id,paid_by,title,currency,amount_minor,base_amount_minor,created_by) VALUES ('e0000000-0000-0000-0000-000000000001','a1111111-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','D','INR',100,100,'c1000000-0000-0000-0000-000000000001') ;
INSERT INTO expense_splits(trip_id,expense_id,member_id,share_minor,base_share_minor) VALUES ('a1111111-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001',100,100);
COMMIT;
CREATE ROLE app NOLOGIN; GRANT USAGE ON SCHEMA public, auth TO app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO app;
SET ROLE app;
SELECT set_config('app.user_id','22222222-2222-2222-2222-222222222222',false);
SELECT CASE WHEN count(*)=0 THEN 'PASS outsider sees no expenses' ELSE 'FAIL outsider sees expenses' END FROM expenses;
SELECT CASE WHEN count(*)=0 THEN 'PASS outsider sees no balances' ELSE 'FAIL outsider sees balances' END FROM member_balances;
SELECT CASE WHEN count(*)=0 THEN 'PASS outsider sees no trips' ELSE 'FAIL outsider sees trips' END FROM trips;
SELECT CASE WHEN count(*)=0 THEN 'PASS outsider sees no other users' ELSE 'FAIL outsider sees other users' END FROM users WHERE id <> '22222222-2222-2222-2222-222222222222';
DO $$ BEGIN
  BEGIN INSERT INTO expenses(id,trip_id,paid_by,title,currency,amount_minor,base_amount_minor,created_by) VALUES ('e0000000-0000-0000-0000-0000000000aa','a1111111-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','X','INR',1,1,'c1000000-0000-0000-0000-000000000001'); RAISE NOTICE 'FAIL outsider insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS outsider insert blocked'; END;
  BEGIN INSERT INTO trips(owner_id,name) VALUES ('11111111-1111-1111-1111-111111111111','Hijack'); RAISE NOTICE 'FAIL trip for someone else accepted';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS cannot create trip owned by another user'; END;
END $$;
SELECT set_config('app.user_id','11111111-1111-1111-1111-111111111111',false);
SELECT CASE WHEN count(*)=1 THEN 'PASS member sees the trip expense' ELSE 'FAIL member cannot see expense' END FROM expenses;
SELECT CASE WHEN count(*)=1 THEN 'PASS member sees only own user row' ELSE 'FAIL users rows leak' END FROM users;
INSERT INTO trips(id,owner_id,name) VALUES ('a3333333-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','Mine');
INSERT INTO trip_members(trip_id,user_id,display_name,role) VALUES ('a3333333-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','A','owner');
SELECT 'PASS owner creates trip and first owner row', count(*) FROM trip_members WHERE trip_id='a3333333-0000-0000-0000-000000000003';
