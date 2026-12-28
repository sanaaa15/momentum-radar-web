from backend.compare_paper_targets import outcome


def test_ignores_entry_and_incomplete_candles_and_counts_costs():
    bars=[(60000,10,20,1),(120000,10,11,9),(180000,10,20,1)]
    result=outcome(bars,start=90000,entry=10,quantity=100,stop=8,target=11,
                   tick=.05,entry_fee=20,exit_fee=20,cutoff=180000)
    assert result == {"reason":"target","net":55.0}
    assert outcome(bars,start=90000,entry=10,quantity=100,stop=8,target=11,
                   tick=.05,entry_fee=20,exit_fee=20,cutoff=179999)["reason"] == "unresolved"


def test_ambiguous_candle_uses_stop():
    result=outcome([(120000,10,12,7)],start=90000,entry=10,quantity=100,
                   stop=8,target=11,tick=.05,entry_fee=20,exit_fee=20,cutoff=180000)
    assert result == {"reason":"stop","net":-245.0}
