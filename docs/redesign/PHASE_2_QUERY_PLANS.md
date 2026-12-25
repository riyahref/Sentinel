# Phase 2: query plans

Postgres 16 with default settings and a 1 GB limit, 100 services with 8,640,000 checks over 30 days, everything in memory that fits. Written by `EXPLAIN (ANALYZE, BUFFERS)` for the statements of the API itself: "before" is commit `81602f3`. The times through the API are in the [completion report](PHASE_2_COMPLETION_REPORT.md).

## Before: service list

```text
Sort  (cost=1324930.31..1324930.56 rows=100 width=245) (actual time=2061.374..2061.465 rows=100 loops=1)
  Sort Key: s.created_at DESC
  Sort Method: quicksort  Memory: 47kB
  Buffers: shared hit=283594 read=102646
  ->  Nested Loop Left Join  (cost=351304.57..1324926.99 rows=100 width=245) (actual time=1858.322..2061.260 rows=100 loops=1)
        Buffers: shared hit=283594 read=102646
        ->  Nested Loop Left Join  (cost=341473.86..341850.40 rows=100 width=227) (actual time=1855.213..1856.476 rows=100 loops=1)
              Buffers: shared hit=4539 read=102646
              ->  Hash Right Join  (cost=341473.30..341502.41 rows=100 width=122) (actual time=1855.162..1855.660 rows=100 loops=1)
                    Hash Cond: (checks.service_id = s.id)
                    Buffers: shared hit=4039 read=102646
                    ->  Finalize GroupAggregate  (cost=341469.05..341496.89 rows=100 width=64) (actual time=1630.407..1630.799 rows=100 loops=1)
                          Group Key: checks.service_id
                          Buffers: shared hit=4037 read=102646
                          ->  Gather Merge  (cost=341469.05..341492.39 rows=200 width=64) (actual time=1630.383..1630.634 rows=300 loops=1)
                                Workers Planned: 2
                                Workers Launched: 2
                                Buffers: shared hit=4037 read=102646
                                ->  Sort  (cost=340469.03..340469.28 rows=100 width=64) (actual time=1614.129..1614.151 rows=100 loops=3)
                                      Sort Key: checks.service_id
                                      Sort Method: quicksort  Memory: 33kB
                                      Buffers: shared hit=4037 read=102646
                                      Worker 0:  Sort Method: quicksort  Memory: 33kB
                                      Worker 1:  Sort Method: quicksort  Memory: 33kB
                                      ->  Partial HashAggregate  (cost=340464.71..340465.71 rows=100 width=64) (actual time=1614.038..1614.051 rows=100 loops=3)
                                            Group Key: checks.service_id
                                            Batches: 1  Memory Usage: 48kB
                                            Buffers: shared hit=4023 read=102646
                                            Worker 0:  Batches: 1  Memory Usage: 48kB
                                            Worker 1:  Batches: 1  Memory Usage: 48kB
                                            ->  Parallel Seq Scan on checks  (cost=0.00..169669.86 rows=3595681 width=25) (actual time=92.900..630.921 rows=2876100 loops=3)
                                                  Filter: (checked_at >= (now() - '30 days'::interval))
                                                  Rows Removed by Filter: 3900
                                                  Buffers: shared hit=4023 read=102646
                    ->  Hash  (cost=3.00..3.00 rows=100 width=74) (actual time=224.742..224.743 rows=100 loops=1)
                          Buckets: 1024  Batches: 1  Memory Usage: 19kB
                          Buffers: shared hit=2
                          ->  Seq Scan on services s  (cost=0.00..3.00 rows=100 width=74) (actual time=224.683..224.696 rows=100 loops=1)
                                Buffers: shared hit=2
              ->  Limit  (cost=0.56..3.46 rows=1 width=121) (actual time=0.007..0.007 rows=1 loops=100)
                    Buffers: shared hit=500
                    ->  Index Scan Backward using unique_service_checked_at on checks checks_1  (cost=0.56..250557.20 rows=86401 width=121) (actual time=0.006..0.006 rows=1 loops=100)
                          Index Cond: (service_id = s.id)
                          Buffers: shared hit=500
        ->  Aggregate  (cost=9830.71..9830.72 rows=1 width=32) (actual time=2.032..2.032 rows=1 loops=100)
              Buffers: shared hit=279055
              ->  Bitmap Heap Scan on checks checks_2  (cost=129.00..9823.77 rows=2774 width=4) (actual time=0.520..1.725 rows=2763 loops=100)
                    Recheck Cond: ((service_id = s.id) AND (checked_at >= (now() - '24:00:00'::interval)))
                    Heap Blocks: exact=276300
                    Buffers: shared hit=279055
                    ->  Bitmap Index Scan on unique_service_checked_at  (cost=0.00..128.31 rows=2774 width=0) (actual time=0.283..0.283 rows=2763 loops=100)
                          Index Cond: ((service_id = s.id) AND (checked_at >= (now() - '24:00:00'::interval)))
                          Buffers: shared hit=2755
        SubPlan 1
          ->  Seq Scan on incidents i  (cost=0.00..0.00 rows=1 width=0) (actual time=0.000..0.000 rows=0 loops=100)
                Filter: ((resolved_at IS NULL) AND (service_id = s.id))
Planning:
  Buffers: shared hit=10
Planning Time: 0.338 ms
JIT:
  Functions: 55
  Options: Inlining true, Optimization true, Expressions true, Deforming true
  Timing: Generation 4.747 ms, Inlining 126.201 ms, Optimization 203.299 ms, Emission 173.906 ms, Total 508.154 ms
Execution Time: 2064.262 ms
```

## Before: one service, the source of its 30-day figures

```text
Sort  (cost=122998.31..122998.32 rows=1 width=245) (actual time=477.433..481.855 rows=1 loops=1)
  Sort Key: s.created_at DESC
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=2796 read=86057
  ->  Nested Loop Left Join  (cost=14780.36..122998.30 rows=1 width=245) (actual time=477.390..481.839 rows=1 loops=1)
        Buffers: shared hit=2796 read=86057
        ->  Nested Loop Left Join  (cost=4949.66..113167.54 rows=1 width=227) (actual time=471.435..475.878 rows=1 loops=1)
              Buffers: shared hit=33 read=86030
              ->  Nested Loop Left Join  (cost=0.56..6.73 rows=1 width=179) (actual time=27.813..27.840 rows=1 loops=1)
                    Buffers: shared hit=6 read=1
                    ->  Seq Scan on services s  (cost=0.00..3.25 rows=1 width=74) (actual time=27.744..27.769 rows=1 loops=1)
                          Filter: (id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid)
                          Rows Removed by Filter: 99
                          Buffers: shared hit=1 read=1
                    ->  Limit  (cost=0.56..3.46 rows=1 width=121) (actual time=0.054..0.055 rows=1 loops=1)
                          Buffers: shared hit=5
                          ->  Index Scan Backward using unique_service_checked_at on checks  (cost=0.56..250557.20 rows=86401 width=121) (actual time=0.050..0.051 rows=1 loops=1)
                                Index Cond: (service_id = s.id)
                                Buffers: shared hit=5
              ->  Finalize GroupAggregate  (cost=4949.10..113160.79 rows=1 width=64) (actual time=443.610..448.024 rows=1 loops=1)
                    Buffers: shared hit=27 read=86029
                    ->  Gather  (cost=4949.10..113160.75 rows=2 width=64) (actual time=442.642..447.944 rows=3 loops=1)
                          Workers Planned: 2
                          Workers Launched: 2
                          Buffers: shared hit=27 read=86029
                          ->  Partial GroupAggregate  (cost=3949.10..112160.55 rows=1 width=64) (actual time=417.475..417.477 rows=1 loops=3)
                                Buffers: shared hit=27 read=86029
                                ->  Parallel Bitmap Heap Scan on checks checks_1  (cost=3949.10..110542.47 rows=35957 width=25) (actual time=26.266..381.150 rows=28761 loops=3)
                                      Recheck Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (checked_at >= (now() - '30 days'::interval)))
                                      Rows Removed by Index Recheck: 887078
                                      Heap Blocks: exact=19951 lossy=13077
                                      Buffers: shared hit=27 read=86029
                                      ->  Bitmap Index Scan on unique_service_checked_at  (cost=0.00..3927.53 rows=86296 width=0) (actual time=37.365..37.365 rows=86283 loops=1)
                                            Index Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (checked_at >= (now() - '30 days'::interval)))
                                            Buffers: shared hit=26 read=740
        ->  Aggregate  (cost=9830.71..9830.72 rows=1 width=32) (actual time=5.906..5.907 rows=1 loops=1)
              Buffers: shared hit=2763 read=27
              ->  Bitmap Heap Scan on checks checks_2  (cost=129.00..9823.77 rows=2774 width=4) (actual time=1.569..4.850 rows=2763 loops=1)
                    Recheck Cond: ((service_id = s.id) AND (checked_at >= (now() - '24:00:00'::interval)))
                    Heap Blocks: exact=2763
                    Buffers: shared hit=2763 read=27
                    ->  Bitmap Index Scan on unique_service_checked_at  (cost=0.00..128.31 rows=2774 width=0) (actual time=1.056..1.057 rows=2763 loops=1)
                          Index Cond: ((service_id = s.id) AND (checked_at >= (now() - '24:00:00'::interval)))
                          Buffers: shared read=27
        SubPlan 1
          ->  Seq Scan on incidents i  (cost=0.00..0.00 rows=1 width=0) (actual time=0.012..0.013 rows=0 loops=1)
                Filter: ((resolved_at IS NULL) AND (service_id = s.id))
Planning:
  Buffers: shared hit=5 read=5
Planning Time: 0.441 ms
JIT:
  Functions: 48
  Options: Inlining false, Optimization false, Expressions true, Deforming true
  Timing: Generation 6.155 ms, Inlining 0.000 ms, Optimization 1.743 ms, Emission 59.073 ms, Total 66.972 ms
Execution Time: 484.586 ms
```

## After: service list

```text
Sort  (cost=4508388.91..4508389.16 rows=100 width=304) (actual time=238.056..238.088 rows=100 loops=1)
  Sort Key: s.created_at DESC
  Sort Method: quicksort  Memory: 50kB
  Buffers: shared hit=14977, temp read=1558 written=1563
  CTE picked
    ->  Seq Scan on services s_1  (cost=0.00..3.00 rows=100 width=106) (actual time=0.011..0.025 rows=100 loops=1)
          Buffers: shared hit=2
  CTE unverified_days
    ->  Hash Anti Join  (cost=155.02..9550.77 rows=50000 width=24) (actual time=2.026..2.030 rows=0 loops=1)
          Hash Cond: ((s_2.id = d.service_id) AND (date_bin('24:00:00'::interval, day.day, '2000-01-01 00:00:00+00'::timestamp with time zone) = d.bucket))
          Buffers: shared hit=70
          ->  Nested Loop  (cost=0.02..2002.02 rows=100000 width=24) (actual time=0.017..0.633 rows=3000 loops=1)
                ->  CTE Scan on picked s_2  (cost=0.00..2.00 rows=100 width=16) (actual time=0.001..0.013 rows=100 loops=1)
                ->  Function Scan on generate_series day  (cost=0.02..10.02 rows=1000 width=8) (actual time=0.000..0.002 rows=30 loops=100)
          ->  Hash  (cost=104.00..104.00 rows=3400 width=24) (actual time=0.773..0.774 rows=3400 loops=1)
                Buckets: 4096  Batches: 1  Memory Usage: 218kB
                Buffers: shared hit=70
                ->  Seq Scan on check_rollups_1d d  (cost=0.00..104.00 rows=3400 width=24) (actual time=0.015..0.306 rows=3400 loops=1)
                      Buffers: shared hit=70
  CTE many
    ->  Aggregate  (cost=5277.41..5277.43 rows=1 width=1) (never executed)
          ->  Sort  (cost=4902.41..5027.41 rows=50000 width=24) (never executed)
                Sort Key: unverified_days_1.day
                ->  CTE Scan on unverified_days unverified_days_1  (cost=0.00..1000.00 rows=50000 width=24) (never executed)
  ->  Nested Loop  (cost=4382644.31..4493554.39 rows=100 width=304) (actual time=123.933..237.862 rows=100 loops=1)
        Buffers: shared hit=14977, temp read=1558 written=1563
        ->  Nested Loop Left Join  (cost=4381894.72..4418589.11 rows=100 width=278) (actual time=123.453..216.015 rows=100 loops=1)
              Buffers: shared hit=7135, temp read=1558 written=1563
              ->  Merge Left Join  (cost=4381894.16..4418241.11 rows=100 width=173) (actual time=123.394..214.640 rows=100 loops=1)
                    Merge Cond: (s.id = "*SELECT* 1".service_id)
                    Buffers: shared hit=6635, temp read=1558 written=1563
                    ->  Merge Left Join  (cost=65066.32..65668.04 rows=100 width=157) (actual time=121.344..212.516 rows=100 loops=1)
                          Merge Cond: (s.id = checks.service_id)
                          Buffers: shared hit=6565, temp read=1558 written=1563
                          ->  Sort  (cost=5.32..5.57 rows=100 width=109) (actual time=0.121..0.162 rows=100 loops=1)
                                Sort Key: s.id
                                Sort Method: quicksort  Memory: 35kB
                                Buffers: shared hit=2
                                ->  CTE Scan on picked s  (cost=0.00..2.00 rows=100 width=109) (actual time=0.017..0.076 rows=100 loops=1)
                                      Buffers: shared hit=2
                          ->  GroupAggregate  (cost=65061.00..65659.97 rows=100 width=64) (actual time=121.217..212.123 rows=100 loops=1)
                                Group Key: checks.service_id
                                Buffers: shared hit=6563, temp read=1558 written=1563
                                InitPlan 6 (returns $5)
                                  ->  Result  (cost=0.00..0.01 rows=1 width=8) (actual time=0.003..0.003 rows=1 loops=1)
                                InitPlan 7 (returns $6)
                                  ->  Result  (cost=0.00..0.01 rows=1 width=8) (actual time=0.001..0.002 rows=1 loops=1)
                                InitPlan 8 (returns $7)
                                  ->  CTE Scan on picked  (cost=0.00..2.00 rows=100 width=16) (actual time=0.001..0.007 rows=100 loops=1)
                                ->  Sort  (cost=65058.97..65125.27 rows=26521 width=29) (actual time=120.248..154.588 rows=276300 loops=1)
                                      Sort Key: checks.service_id
                                      Sort Method: external merge  Disk: 12464kB
                                      Buffers: shared hit=6563, temp read=1558 written=1563
                                      ->  Bitmap Heap Scan on checks  (cost=1237.44..63110.36 rows=26521 width=29) (actual time=12.814..43.934 rows=276300 loops=1)
                                            Recheck Cond: ((service_id = ANY ($7)) AND (checked_at >= (now() - '24:00:00'::interval)))
                                            Heap Blocks: exact=3808
                                            Buffers: shared hit=6563
                                            ->  Bitmap Index Scan on unique_service_checked_at  (cost=0.00..1230.80 rows=26521 width=0) (actual time=12.275..12.276 rows=276300 loops=1)
                                                  Index Cond: ((service_id = ANY ($7)) AND (checked_at >= (now() - '24:00:00'::interval)))
                                                  Buffers: shared hit=2755
                    ->  GroupAggregate  (cost=4316827.84..4352569.32 rows=200 width=32) (actual time=2.045..2.051 rows=0 loops=1)
                          Group Key: "*SELECT* 1".service_id
                          Buffers: shared hit=70
                          ->  Merge Join  (cost=4316827.84..4338750.63 rows=1105015 width=48) (actual time=2.043..2.049 rows=0 loops=1)
                                Merge Cond: ((u.id = "*SELECT* 1".service_id) AND (u.day = "*SELECT* 1".day))
                                Buffers: shared hit=70
                                ->  Sort  (cost=4902.41..5027.41 rows=50000 width=24) (actual time=2.042..2.043 rows=0 loops=1)
                                      Sort Key: u.id, u.day
                                      Sort Method: quicksort  Memory: 25kB
                                      Buffers: shared hit=70
                                      ->  CTE Scan on unverified_days u  (cost=0.00..1000.00 rows=50000 width=24) (actual time=2.028..2.029 rows=0 loops=1)
                                            Buffers: shared hit=70
                                ->  Materialize  (cost=4311925.43..4316345.49 rows=884012 width=56) (never executed)
                                      ->  Sort  (cost=4311925.43..4314135.46 rows=884012 width=56) (never executed)
                                            Sort Key: "*SELECT* 1".service_id, "*SELECT* 1".day
                                            ->  Append  (cost=16578.70..4164181.86 rows=884012 width=56) (never executed)
                                                  ->  Subquery Scan on "*SELECT* 1"  (cost=16578.70..3092463.16 rows=20000 width=56) (never executed)
                                                        ->  Nested Loop  (cost=16578.70..3092263.16 rows=20000 width=56) (never executed)
                                                              ->  HashAggregate  (cost=1125.02..1127.02 rows=200 width=8) (never executed)
                                                                    Group Key: unverified_days.day
                                                                    InitPlan 9 (returns $8)
                                                                      ->  CTE Scan on many  (cost=0.00..0.02 rows=1 width=1) (never executed)
                                                                    ->  Result  (cost=0.00..1000.00 rows=50000 width=8) (never executed)
                                                                          One-Time Filter: (NOT $8)
                                                                          ->  CTE Scan on unverified_days  (cost=0.00..1000.00 rows=50000 width=8) (never executed)
                                                              ->  HashAggregate  (cost=15453.68..15454.68 rows=100 width=56) (never executed)
                                                                    Group Key: checks_1.service_id
                                                                    InitPlan 10 (returns $10)
                                                                      ->  CTE Scan on unverified_days u_1  (cost=0.00..1125.00 rows=250 width=16) (never executed)
                                                                            Filter: (day = unverified_days.day)
                                                                    ->  Bitmap Heap Scan on checks checks_1  (cost=218.27..14215.08 rows=4131 width=25) (never executed)
                                                                          Recheck Cond: ((service_id = ANY ($10)) AND (checked_at >= GREATEST(unverified_days.day, (now() - '30 days'::interval))) AND (checked_at < (unverified_days.day + '24:00:00'::interval)))
                                                                          ->  Bitmap Index Scan on unique_service_checked_at  (cost=0.00..217.23 rows=4131 width=0) (never executed)
                                                                                Index Cond: ((service_id = ANY ($10)) AND (checked_at >= GREATEST(unverified_days.day, (now() - '30 days'::interval))) AND (checked_at < (unverified_days.day + '24:00:00'::interval)))
                                                  ->  Subquery Scan on "*SELECT* 2"  (cost=811681.02..1067298.64 rows=864012 width=56) (never executed)
                                                        ->  Result  (cost=811681.02..1058658.52 rows=864012 width=56) (never executed)
                                                              One-Time Filter: $11
                                                              InitPlan 11 (returns $11)
                                                                ->  CTE Scan on many many_1  (cost=0.00..0.02 rows=1 width=1) (never executed)
                                                              ->  Finalize GroupAggregate  (cost=811681.00..1050018.38 rows=864012 width=56) (never executed)
                                                                    Group Key: checks_2.service_id, (date_bin('24:00:00'::interval, checks_2.checked_at, '2000-01-01 00:00:00+00'::timestamp with time zone))
                                                                    ->  Gather Merge  (cost=811681.00..1013297.87 rows=1728024 width=56) (never executed)
                                                                          Workers Planned: 2
                                                                          Workers Launched: 0
                                                                          ->  Sort  (cost=810680.97..812841.00 rows=864012 width=56) (never executed)
                                                                                Sort Key: checks_2.service_id, (date_bin('24:00:00'::interval, checks_2.checked_at, '2000-01-01 00:00:00+00'::timestamp with time zone))
                                                                                ->  Partial HashAggregate  (cost=600721.92..666420.40 rows=864012 width=56) (never executed)
                                                                                      Group Key: checks_2.service_id, date_bin('24:00:00'::interval, checks_2.checked_at, '2000-01-01 00:00:00+00'::timestamp with time zone)
                                                                                      Planned Partitions: 16
                                                                                      ->  Parallel Seq Scan on checks checks_2  (cost=0.00..205453.96 rows=3513493 width=33) (never executed)
                                                                                            Filter: ((checked_at >= (now() - '30 days'::interval)) AND (checked_at < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)))
              ->  Limit  (cost=0.56..3.46 rows=1 width=121) (actual time=0.012..0.012 rows=1 loops=100)
                    Buffers: shared hit=500
                    ->  Index Scan Backward using unique_service_checked_at on checks checks_3  (cost=0.56..250557.20 rows=86401 width=121) (actual time=0.011..0.011 rows=1 loops=100)
                          Index Cond: (service_id = s.id)
                          Buffers: shared hit=500
        ->  Aggregate  (cost=749.59..749.62 rows=1 width=48) (actual time=0.212..0.212 rows=1 loops=100)
              Buffers: shared hit=7842
              ->  Append  (cost=4.66..745.09 rows=200 width=15) (actual time=0.021..0.190 rows=205 loops=100)
                    Buffers: shared hit=7842
                    ->  Subquery Scan on "*SELECT* 1_1"  (cost=4.66..61.14 rows=29 width=15) (actual time=0.021..0.048 rows=29 loops=100)
                          Buffers: shared hit=3105
                          ->  Bitmap Heap Scan on check_rollups_1d  (cost=4.66..60.85 rows=29 width=15) (actual time=0.014..0.039 rows=29 loops=100)
                                Recheck Cond: ((service_id = s.id) AND (bucket >= (now() - '30 days'::interval)) AND (bucket < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                Heap Blocks: exact=2900
                                Buffers: shared hit=3105
                                ->  Bitmap Index Scan on check_rollups_1d_pkey  (cost=0.00..4.65 rows=29 width=0) (actual time=0.008..0.008 rows=29 loops=100)
                                      Index Cond: ((service_id = s.id) AND (bucket >= (now() - '30 days'::interval)) AND (bucket < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                      Buffers: shared hit=205
                    ->  Subquery Scan on "*SELECT* 2_1"  (cost=9.71..295.03 rows=74 width=15) (actual time=0.024..0.046 rows=79 loops=100)
                          Buffers: shared hit=871
                          ->  Result  (cost=9.71..294.29 rows=74 width=15) (actual time=0.023..0.038 rows=79 loops=100)
                                One-Time Filter: (((now() - '30 days'::interval) > date_bin('24:00:00'::interval, (now() - '30 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND $23)
                                Buffers: shared hit=871
                                InitPlan 12 (returns $23)
                                  ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d d_1  (cost=0.29..4.31 rows=1 width=0) (actual time=0.002..0.002 rows=1 loops=100)
                                        Index Cond: ((service_id = s.id) AND (bucket = date_bin('24:00:00'::interval, (now() - '30 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                        Heap Fetches: 0
                                        Buffers: shared hit=201
                                ->  Bitmap Heap Scan on check_rollups_5m  (cost=5.41..289.99 rows=74 width=12) (actual time=0.015..0.022 rows=79 loops=100)
                                      Recheck Cond: ((service_id = s.id) AND (bucket >= date_bin('00:05:00'::interval, (((now() - '30 days'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket < (date_bin('24:00:00'::interval, (now() - '30 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) + '24:00:00'::interval)))
                                      Heap Blocks: exact=285
                                      Buffers: shared hit=670
                                      ->  Bitmap Index Scan on check_rollups_5m_pkey  (cost=0.00..5.37 rows=74 width=0) (actual time=0.011..0.011 rows=79 loops=100)
                                            Index Cond: ((service_id = s.id) AND (bucket >= date_bin('00:05:00'::interval, (((now() - '30 days'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket < (date_bin('24:00:00'::interval, (now() - '30 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) + '24:00:00'::interval)))
                                            Buffers: shared hit=385
                    ->  Subquery Scan on "*SELECT* 3"  (cost=4.88..33.09 rows=6 width=15) (actual time=0.009..0.014 rows=7 loops=100)
                          Buffers: shared hit=1301
                          ->  Result  (cost=4.88..33.03 rows=6 width=15) (actual time=0.009..0.013 rows=7 loops=100)
                                One-Time Filter: (((now() - '30 days'::interval) > date_bin('24:00:00'::interval, (now() - '30 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND $24)
                                Buffers: shared hit=1301
                                InitPlan 13 (returns $24)
                                  ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d d_2  (cost=0.29..4.31 rows=1 width=0) (actual time=0.001..0.001 rows=1 loops=100)
                                        Index Cond: ((service_id = s.id) AND (bucket = date_bin('24:00:00'::interval, (now() - '30 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                        Heap Fetches: 0
                                        Buffers: shared hit=201
                                ->  Index Scan using unique_service_checked_at on checks checks_4  (cost=0.58..28.71 rows=6 width=1) (actual time=0.005..0.009 rows=7 loops=100)
                                      Index Cond: ((service_id = s.id) AND (checked_at >= (now() - '30 days'::interval)) AND (checked_at < date_bin('00:05:00'::interval, (((now() - '30 days'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                      Buffers: shared hit=1100
                    ->  Subquery Scan on "*SELECT* 4"  (cost=9.79..317.63 rows=80 width=15) (actual time=0.020..0.048 rows=79 loops=100)
                          Buffers: shared hit=1264
                          ->  Result  (cost=9.79..316.83 rows=80 width=15) (actual time=0.019..0.040 rows=79 loops=100)
                                One-Time Filter: (((now() - '7 days'::interval) > date_bin('24:00:00'::interval, (now() - '7 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND $25)
                                Buffers: shared hit=1264
                                InitPlan 14 (returns $25)
                                  ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d d_3  (cost=0.29..4.31 rows=1 width=0) (actual time=0.001..0.001 rows=1 loops=100)
                                        Index Cond: ((service_id = s.id) AND (bucket = date_bin('24:00:00'::interval, (now() - '7 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                        Heap Fetches: 0
                                        Buffers: shared hit=201
                                ->  Bitmap Heap Scan on check_rollups_5m check_rollups_5m_1  (cost=5.48..312.52 rows=80 width=12) (actual time=0.013..0.027 rows=79 loops=100)
                                      Recheck Cond: ((service_id = s.id) AND (bucket >= date_bin('00:05:00'::interval, (((now() - '7 days'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket < (date_bin('24:00:00'::interval, (now() - '7 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) + '24:00:00'::interval)))
                                      Heap Blocks: exact=678
                                      Buffers: shared hit=1063
                                      ->  Bitmap Index Scan on check_rollups_5m_pkey  (cost=0.00..5.45 rows=80 width=0) (actual time=0.010..0.010 rows=79 loops=100)
                                            Index Cond: ((service_id = s.id) AND (bucket >= date_bin('00:05:00'::interval, (((now() - '7 days'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket < (date_bin('24:00:00'::interval, (now() - '7 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) + '24:00:00'::interval)))
                                            Buffers: shared hit=385
                    ->  Subquery Scan on "*SELECT* 5"  (cost=4.88..37.13 rows=7 width=15) (actual time=0.008..0.014 rows=7 loops=100)
                          Buffers: shared hit=1301
                          ->  Result  (cost=4.88..37.06 rows=7 width=15) (actual time=0.008..0.013 rows=7 loops=100)
                                One-Time Filter: (((now() - '7 days'::interval) > date_bin('24:00:00'::interval, (now() - '7 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND $26)
                                Buffers: shared hit=1301
                                InitPlan 15 (returns $26)
                                  ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d d_4  (cost=0.29..4.31 rows=1 width=0) (actual time=0.001..0.001 rows=1 loops=100)
                                        Index Cond: ((service_id = s.id) AND (bucket = date_bin('24:00:00'::interval, (now() - '7 days'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                        Heap Fetches: 0
                                        Buffers: shared hit=201
                                ->  Index Scan using unique_service_checked_at on checks checks_5  (cost=0.58..32.73 rows=7 width=1) (actual time=0.004..0.009 rows=7 loops=100)
                                      Index Cond: ((service_id = s.id) AND (checked_at >= (now() - '7 days'::interval)) AND (checked_at < date_bin('00:05:00'::interval, (((now() - '7 days'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                      Buffers: shared hit=1100
                    ->  Values Scan on "*VALUES*"  (cost=0.00..0.06 rows=4 width=15) (actual time=0.002..0.004 rows=4 loops=100)
        SubPlan 4
          ->  Seq Scan on incidents i  (cost=0.00..0.00 rows=1 width=0) (actual time=0.000..0.000 rows=0 loops=100)
                Filter: ((resolved_at IS NULL) AND (service_id = s.id))
Planning:
  Buffers: shared hit=10
Planning Time: 2.526 ms
Execution Time: 241.525 ms
```

## After: 30-day metrics of one service

```text
Sort  (cost=633156.82..633157.32 rows=200 width=56) (actual time=19.237..19.257 rows=361 loops=1)
  Sort Key: (date_bin('02:00:00'::interval, check_rollups_5m.bucket, '2000-01-01 00:00:00+00'::timestamp with time zone))
  Sort Method: quicksort  Memory: 75kB
  Buffers: shared hit=2270
  ->  HashAggregate  (cost=633136.18..633149.18 rows=200 width=56) (actual time=18.963..19.139 rows=361 loops=1)
        Group Key: date_bin('02:00:00'::interval, check_rollups_5m.bucket, '2000-01-01 00:00:00+00'::timestamp with time zone)
        Batches: 1  Memory Usage: 301kB
        Buffers: shared hit=2270
        ->  Result  (cost=359.77..624844.73 rows=144199 width=57) (actual time=0.491..8.021 rows=8629 loops=1)
              Buffers: shared hit=2270
              ->  Append  (cost=359.77..623042.25 rows=144199 width=57) (actual time=0.489..7.154 rows=8629 loops=1)
                    Buffers: shared hit=2270
                    ->  Hash Join  (cost=359.77..15625.20 rows=1342 width=117) (actual time=0.489..2.634 rows=8431 loops=1)
                          Hash Cond: (date_bin('24:00:00'::interval, check_rollups_5m.bucket, '2000-01-01 00:00:00+00'::timestamp with time zone) = check_rollups_1d.bucket)
                          Buffers: shared hit=265
                          ->  Bitmap Heap Scan on check_rollups_5m  (cost=354.50..15594.67 rows=8946 width=117) (actual time=0.444..1.223 rows=8431 loops=1)
                                Recheck Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (bucket >= date_bin('00:05:00'::interval, (((now() - '720:00:00'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                Heap Blocks: exact=203
                                Buffers: shared hit=262
                                ->  Bitmap Index Scan on check_rollups_5m_pkey  (cost=0.00..352.27 rows=8946 width=0) (actual time=0.418..0.419 rows=8431 loops=1)
                                      Index Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (bucket >= date_bin('00:05:00'::interval, (((now() - '720:00:00'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                      Buffers: shared hit=59
                          ->  Hash  (cost=4.89..4.89 rows=30 width=8) (actual time=0.035..0.036 rows=30 loops=1)
                                Buckets: 1024  Batches: 1  Memory Usage: 10kB
                                Buffers: shared hit=3
                                ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d  (cost=0.29..4.89 rows=30 width=8) (actual time=0.024..0.027 rows=30 loops=1)
                                      Index Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (bucket >= date_bin('24:00:00'::interval, (now() - '720:00:00'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                      Heap Fetches: 0
                                      Buffers: shared hit=3
                    ->  Nested Loop  (cost=1775.63..606696.05 rows=142857 width=56) (actual time=0.134..3.980 rows=198 loops=1)
                          Buffers: shared hit=2005
                          ->  Function Scan on generate_series day  (cost=0.02..4345.02 rows=333 width=8) (actual time=0.051..0.057 rows=2 loops=1)
                                Filter: (GREATEST(day, (now() - '720:00:00'::interval)) < CASE WHEN (hashed SubPlan 2) THEN date_bin('00:05:00'::interval, (((now() - '720:00:00'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) ELSE (day + '24:00:00'::interval) END)
                                Rows Removed by Filter: 29
                                Buffers: shared hit=3
                                SubPlan 2
                                  ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d d  (cost=0.28..4.96 rows=34 width=8) (actual time=0.022..0.025 rows=34 loops=1)
                                        Index Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (bucket < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                        Heap Fetches: 0
                                        Buffers: shared hit=3
                          ->  HashAggregate  (cost=1775.61..1804.57 rows=429 width=56) (actual time=1.899..1.950 rows=99 loops=2)
                                Group Key: date_bin('00:05:00'::interval, checks.checked_at, '2000-01-01 00:00:00+00'::timestamp with time zone)
                                Batches: 1  Memory Usage: 157kB
                                Buffers: shared hit=2002
                                InitPlan 3 (returns $2)
                                  ->  Seq Scan on services  (cost=0.00..3.25 rows=1 width=4) (actual time=0.005..0.009 rows=1 loops=1)
                                        Filter: (id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid)
                                        Rows Removed by Filter: 99
                                        Buffers: shared hit=2
                                InitPlan 4 (returns $4)
                                  ->  Index Only Scan using check_rollups_1d_pkey on check_rollups_1d d_1  (cost=0.29..4.31 rows=1 width=0) (actual time=0.007..0.007 rows=0 loops=2)
                                        Index Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (bucket < date_bin('24:00:00'::interval, now(), '2000-01-01 00:00:00+00'::timestamp with time zone)) AND (bucket = date_bin('24:00:00'::interval, day.day, '2000-01-01 00:00:00+00'::timestamp with time zone)))
                                        Heap Fetches: 0
                                        Buffers: shared hit=3
                                ->  Bitmap Heap Scan on checks  (cost=22.09..1685.97 rows=432 width=13) (actual time=0.324..1.064 rows=986 loops=2)
                                      Recheck Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (checked_at >= GREATEST(day.day, (now() - '720:00:00'::interval))) AND (checked_at < CASE WHEN $4 THEN date_bin('00:05:00'::interval, (((now() - '720:00:00'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) ELSE (day.day + '24:00:00'::interval) END))
                                      Heap Blocks: exact=1973
                                      Buffers: shared hit=2000
                                      ->  Bitmap Index Scan on unique_service_checked_at  (cost=0.00..21.98 rows=432 width=0) (actual time=0.205..0.205 rows=986 loops=2)
                                            Index Cond: ((service_id = '1c75ef81-82b1-46f9-91ad-1d257bb351dd'::uuid) AND (checked_at >= GREATEST(day.day, (now() - '720:00:00'::interval))) AND (checked_at < CASE WHEN $4 THEN date_bin('00:05:00'::interval, (((now() - '720:00:00'::interval) + '00:05:00'::interval) - '00:00:00.000001'::interval), '2000-01-01 00:00:00+00'::timestamp with time zone) ELSE (day.day + '24:00:00'::interval) END))
                                            Buffers: shared hit=24
Planning Time: 0.994 ms
Execution Time: 19.689 ms
```
