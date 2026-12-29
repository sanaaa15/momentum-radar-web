from decimal import Decimal as D
import json
import subprocess
from backend.paper_costs import nse_options_2026


def test_nse_option_estimate_for_both_sides():
    assert nse_options_2026("BUY", D("100"), 100) == D("28.10")
    assert nse_options_2026("SELL", D("100"), 100) == D("42.80")


def test_research_and_live_fee_models_agree():
    cases=[("BUY","4.55",650),("SELL","4.55",650),("BUY","100",100),("SELL","100",100)]
    script=("const c=require('./backend/research_costs.cjs');"
            "let x='';process.stdin.on('data',d=>x+=d);"
            "process.stdin.on('end',()=>console.log(JSON.stringify(JSON.parse(x).map(([s,p,q])=>c.estimatedOptionFee(Number(p)*q,s,'nse2026')))))")
    proc=subprocess.run(["node","-e",script],input=json.dumps(cases),text=True,capture_output=True,check=True)
    result=json.loads(proc.stdout)
    assert [D(str(value)) for value in result]==[nse_options_2026(side,D(price),quantity) for side,price,quantity in cases]
