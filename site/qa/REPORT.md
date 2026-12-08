# Data QA report — Cat Lab knowledge-base snapshot

Snapshot 2026-12-08T00:13:52Z (vault 3e5ac48): 138 papers, 3197 values, 1672 quotes. Generated 2026-12-08 00:13 UTC by `catlab-kb-engine/eval/export/qa_report.py`. Read-only: nothing in the knowledge base was changed.

| check | count |
|---|---|
| Duplicate values (same paper, field, value and conditions) | 7 |
| Values without a page | 0 |
| Units that fail normalisation | 165 |
| Fields with fewer than 5 values | 1 |
| Papers with no values | 35 |
| Quotes that do not contain their number | 0 |
| Quotes from one page whose spans touch or overlap | 0 |

Also: 7 duplicate groups; 0 values cite a supporting-information page only (p.S…); 161 numeric 'other' values carry no unit (often dimensionless); smallest gap between two quotes of one page: 25 words.

## Duplicate values (same paper, field, value and conditions)

Same paper, field (and quantity for 'other'), value, unit and run conditions; largest groups first. Usually the same number repeated in two Key-numbers rows, or a row restating a metric with other wording.

| paper | field | quantity | value | value ids (paths) |
|---|---|---|---|---|
| B060 | TOC_removal_pct | TOC removal | 30% | cited_values.0, cited_values.2 |
| B075 | OER_overpotential_mV_10mA | OER overpotential at 10 mA cm-2 | 420 mV | cited_values.7, cited_values.11 |
| B076 | faradaic_efficiency_pct | faradaic efficiency (incl. •OH generation efficiency) | 100% | cited_values.0, cited_values.1 |
| B088 | other | E @ J = 10 A g_ox-1 | 1.61 ± 0.015 V vs RHE | key_numbers.5, key_numbers.7 |
| B101 | tafel_slope_mV_dec | Tafel slope | 60 mV dec-1 | cited_values.9, cited_values.10 |
| N005 | other | thermodynamic potential of hydrated .OH formation, cited to justify the 2.5 V vs Ag/AgCl DC bias chosen for EIS | 2.2 V vs Ag/AgCl | cited_values.2, cited_values.3 |
| N005 | other | standard thermodynamic potential of hydrated .OH, used as the fixed reference free energy in the DFT free-energy diagram for water oxidation | 2.4 eV | cited_values.4, cited_values.5 |

## Values without a page

A value without a page cannot be checked against the paper.

None.

## Units that fail normalisation

Metric fields must carry their ontology key's unit; 'other' units must parse as known units with SI prefixes and exponents (most frequent first).

| unit | values | example id | example value |
|---|---|---|---|
| pKa | 9 | B016:cited_values.3 | 6.2 pKa |
| x higher | 5 | B034:key_numbers.43 | ~5x higher for SnO2 than Pt |
| dimensionless | 5 | B044:cited_values.0 | 0.49 dimensionless |
| % decrease | 3 | B046:key_numbers.10 | 36% decrease in apparent rate constant |
| molM % | 3 | B087:key_numbers.2 | 40 molM % |
| branching ratio, dimensionless | 3 | B092:cited_values.2 | 0.7 branching ratio, dimensionless |
| m²Pt/gPt | 3 | B096:key_numbers.17 | 128 vs 122 m²Pt/gPt |
| A g-1(ox) | 3 | B101:cited_values.12 | 3 A g-1(ox) |
| per kg COD | 2 | B034:key_numbers.55 | s.Fr. 4-5 per kg COD |
| V (Ce–PbO2) vs SCE | 2 | B040:key_numbers.6 | 1.60 V (PbO2) / 1.68 V (Ce–PbO2) vs SCE |
| days | 2 | B046:cited_values.0 | 108 days |
| sp3/sp2 ratio (Raman, dimensionless) | 2 | B065:cited_values.0 | 176 sp3/sp2 ratio (Raman, dimensionless) |
| eV lower | 2 | B072:key_numbers.7 | ~0.3 eV lower for LSCF |
| wt % | 2 | B072:key_numbers.13 | ~5 wt % |
| % accuracy | 2 | B076:key_numbers.9 | within 9% accuracy |
| μgPt/cm²geo | 2 | B096:key_numbers.13 | 90 vs 115 μgPt/cm²geo |
| m2/gPt | 2 | B097:key_numbers.10 | ≈130 m2/gPt |
| A·gIrOx⁻¹ | 2 | B100:key_numbers.4 | 55 ± 3 A·gIrOx⁻¹ |
| kg CO2-eq | 2 | N001:key_numbers.26 | 10.3 kg CO2-eq (ATO) vs 4.9 kg CO2-eq (Ni/ATO) |
| RMB/cm2 | 2 | N001:key_numbers.27 | ~0.25 RMB/cm2 (Ni loading adds ~20%) |

## Fields with fewer than 5 values

Ontology metric keys with fewer than five values in the snapshot (0 included).

| field | values |
|---|---|
| oh_rate_umol_h_cm2 | 0 |

## Papers with no values

Reviews and context notes carry no values by design; 'paper' rows first.

| paper | type | first author | year |
|---|---|---|---|
| B010 | review | Simon | 2018 |
| B011 | review | Shi | 2019 |
| B013 | review | Zhang | 2021 |
| B014 | review | Rodrigo | 2014 |
| B015 | review | Martinez-Huitle | 2018 |
| B035 | review | Zhang | 2021 |
| B050 | review | Fabbri | 2014 |
| B051 | review | Martinez-Huitle | 2006 |
| B053 | review | Akbari | 2021 |
| B062 | review | Panizza | 2005 |
| B066 | review | Choudhary | 2021 |
| B078 | review | Xie | 2022 |
| B083 | review | Wang | 2020 |
| N004 | review | Sharma | 2023 |
| N013 | review | Suntivich | 2024 |
| N017 | review | Einaga | 2022 |
| N023 | review | Yuan | 2025 |
| N029 | review | Chen | 2026 |
| N032 | review | Lee | 2022 |
| N037 | review | Alkhadra | 2022 |

## Quotes that do not contain their number

The quote should print the value's number; these quotes do not (by the printed forms checked).

None.

## Quotes from one page whose spans touch or overlap

Two different quotes of one page whose word spans touch (gap 0) or overlap (negative gap).

None.

