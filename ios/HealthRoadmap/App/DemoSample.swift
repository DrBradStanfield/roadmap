#if DEBUG
import Foundation

/// DEBUG only, never in a release build: a synthetic record for demos in the simulator, written into the
/// Demo folder by `--demo-record --demo-sample` when that folder holds no record yet (`DemoRecord.writeSample`).
/// Every value is made up: no person's data. Built through the engine's own edits, so it reads as any record;
/// ios/engine/demo-sample.test.ts checks it reads and fills My health.
enum DemoSample {
    static let argument = "--demo-sample"

    static let json = #"""
{
  "schemaVersion": 4,
  "meta": {"createdAt":"2026-12-01T09:00:00.000Z","updatedAt":"2026-12-01T09:00:00.000Z","lastDeviceId":"demo-sample","lamport":0},
  "profile": {"updatedAt":"2026-12-01T09:00:00.000Z","lamport":1,"unitSystem":"si","sex":"male","birthYear":1972,"birthMonth":5,"heightCm":176,"fieldStamps":{"unitSystem":{"lamport":0,"updatedAt":"2026-12-01T09:00:00.000Z"},"sex":{"lamport":1,"updatedAt":"2026-12-01T09:00:00.000Z"},"birthYear":{"lamport":1,"updatedAt":"2026-12-01T09:00:00.000Z"},"birthMonth":{"lamport":1,"updatedAt":"2026-12-01T09:00:00.000Z"},"heightCm":{"lamport":1,"updatedAt":"2026-12-01T09:00:00.000Z"}}},
  "measurements": [
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"c59b4c7f-af82-4305-80ae-bd6f93d38472","metricType":"weight","value":84.2,"recordedAt":"2026-03-14","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"b247881e-7d57-4a93-920b-f7d62bf2d0c9","metricType":"weight","value":82.6,"recordedAt":"2026-07-02","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"e60d9f0f-2b06-4c80-91cd-a61652a06d92","metricType":"weight","value":81.4,"recordedAt":"2026-11-20","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"1008ea63-95f7-4101-8a74-7999f7614077","metricType":"waist","value":95,"recordedAt":"2026-03-14","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"a91d4a79-1d80-4e83-94ed-6fa7954a3069","metricType":"waist","value":92,"recordedAt":"2026-11-20","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"7d940ab8-d20b-4284-8551-2d4a43a4d256","metricType":"systolic_bp","value":131,"recordedAt":"2026-07-02","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"3e8e57b8-3a89-466d-a97f-580f1d34a86c","metricType":"diastolic_bp","value":84,"recordedAt":"2026-07-02","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"1d783179-4707-4280-8ee0-2e8e032639c1","metricType":"systolic_bp","value":124,"recordedAt":"2026-11-20","createdAt":"2026-12-01T09:00:00.000Z"},
    {"source":"manual","status":"active","correctsId":null,"externalId":null,"id":"b8ff3ba9-ba23-4a0b-91b0-dfaf5fc02c02","metricType":"diastolic_bp","value":79,"recordedAt":"2026-11-20","createdAt":"2026-12-01T09:00:00.000Z"}
  ],
  "medications": [
    {"id":"7f930ca3-ef80-40ce-9ef2-79eac019c225","medicationKey":"statin","drugName":"atorvastatin","doseValue":20,"doseUnit":"mg","updatedAt":"2026-12-01T09:00:00.000Z","lamport":1},
    {"id":"03f39803-30ee-47fb-a96c-3c8c7211bbf3","medicationKey":"ezetimibe","drugName":"ezetimibe","doseValue":10,"doseUnit":"mg","updatedAt":"2026-12-01T09:00:00.000Z","lamport":0},
    {"id":"5c1e7a2b-8f34-4d9a-a1b6-2e7c9d0f3a51","medicationKey":"pcsk9i","drugName":"not_tolerated","doseValue":null,"doseUnit":null,"updatedAt":"2026-12-01T09:00:00.000Z","lamport":0},
    {"id":"9e4b2c7d-1a3f-4b8e-9c5d-6f0a2b3c4d71","medicationKey":"glp1","drugName":"semaglutide_injection","doseValue":0.5,"doseUnit":"mg","updatedAt":"2026-12-01T09:00:00.000Z","lamport":0}
  ],
  "medicationHistory": [
    {"id":"2ba06c36-b403-4bbd-8664-b1dad0a461de","medicationKey":"statin","drugName":"atorvastatin","doseValue":10,"doseUnit":"mg","changeType":"started","updatedAt":"2026-12-01T09:00:00.000Z"},
    {"id":"ddf2711e-8852-45ef-8ce5-7d11a5609b05","medicationKey":"statin","drugName":"atorvastatin","doseValue":20,"doseUnit":"mg","changeType":"dose_changed","updatedAt":"2026-12-01T09:00:00.000Z"},
    {"id":"a27f75a8-9eb0-429e-8240-f44725cb32dd","medicationKey":"ezetimibe","drugName":"ezetimibe","doseValue":10,"doseUnit":"mg","changeType":"started","updatedAt":"2026-12-01T09:00:00.000Z"}
  ],
  "supplements": [
    {"id":"b00456af-eb27-46e0-83e3-dff814b9e69e","supplementKey":"custom_vitamin_d3","supplementName":"Vitamin D3","doseValue":null,"doseUnit":null,"status":"active","startedAt":"2026-12-01T09:00:00.000Z","updatedAt":"2026-12-01T09:00:00.000Z","lamport":0}
  ],
  "supplementHistory": [
    {"id":"aedbde62-4bf2-41dd-acae-4a3508d565e3","supplementKey":"custom_vitamin_d3","supplementName":"Vitamin D3","doseValue":null,"doseUnit":null,"status":"active","startedAt":"2026-12-01T09:00:00.000Z","changeType":"started","updatedAt":"2026-12-01T09:00:00.000Z"}
  ],
  "screenings": {"updatedAt":"2026-12-01T09:00:00.000Z","lamport":4,"colorectalMethod":"fit_annual","fieldStamps":{"colorectalLastDate":{"lamport":2,"updatedAt":"2026-12-01T09:00:00.000Z"},"colorectalMethod":{"lamport":1,"updatedAt":"2026-12-01T09:00:00.000Z"},"colorectalResult":{"lamport":3,"updatedAt":"2026-12-01T09:00:00.000Z"},"prostateDiscussion":{"lamport":4,"updatedAt":"2026-12-01T09:00:00.000Z"}},"colorectalLastDate":"2025-09","colorectalResult":"normal","prostateDiscussion":"will_screen"},
  "labValues": [
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"c36a142b-da27-468b-9a44-1a1b6b697df8","value":3.4,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"ldl","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"60093be8-7a14-4ea4-a541-323e56cbfcab","value":1.08,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"apob","unit":"g/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"2ca5e793-0f77-4b4b-96f6-46cc13b74212","value":5.6,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"total_cholesterol","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"b1a7f9c9-e80c-4b89-83b3-f82b2c0dbec7","value":1.3,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"hdl","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"2c774b31-4985-4424-9a42-9319032d43d1","value":1.6,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"triglycerides","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"0d64e157-7c4c-422b-bd3a-abf672ad65da","value":40,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"hba1c","unit":"mmol/mol","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"5ae7364d-52f2-4b3c-9ab0-48fc49507891","value":86,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"creatinine","unit":"µmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"5a198c1f-66c8-4ad1-bdeb-f43beee27b42","value":2.4,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"ldl","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"e02ff259-d085-4926-8d7d-a4b9a46e9dae","value":0.79,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"apob","unit":"g/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"d0c6e34d-8e8a-4f46-a6dd-3fa42b960372","value":4.5,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"total_cholesterol","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"206d2b90-73af-4bf4-9e13-b8b1f1b22f65","value":1.4,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"hdl","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"5d175f3d-aae3-4a7f-8636-07586caf86bd","value":1.2,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"triglycerides","unit":"mmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"10b2024b-1875-4490-a2ae-247850dffd52","value":39,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"hba1c","unit":"mmol/mol","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"0f37d5dd-d7ef-4cae-be21-c36542cbb913","value":90,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"creatinine","unit":"µmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"9a6b026c-fcef-474e-959a-b4b70c6cd93d","value":42,"recordedAt":"2026-03-10","createdAt":"2026-12-01T09:00:00.000Z","metricName":"lpa","unit":"nmol/L","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"4f1c2a9e-3b7d-4e5a-9c81-2d6f0b8a7e13","value":1.1,"recordedAt":"2025-10-15","createdAt":"2026-12-01T09:00:00.000Z","metricName":"psa","unit":"ng/mL","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"8b2e6d40-71a9-4c3f-b5e2-9a0d3c6f1b72","value":1.2,"recordedAt":"2026-10-28","createdAt":"2026-12-01T09:00:00.000Z","metricName":"psa","unit":"ng/mL","core":true},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"118f2351-138c-4a46-be30-a5a1f8673ac1","metricName":"egfr","value":88,"unit":"mL/min/1.73m²","recordedAt":"2026-10-28T00:00:00.000Z","createdAt":"2026-12-01T09:00:00.000Z"},
    {"referenceLow":null,"referenceHigh":null,"source":"manual","status":"active","correctsId":null,"id":"81c7ac81-dbf9-47a1-949c-499e154c7bfd","metricName":"ferritin","value":140,"unit":"µg/L","recordedAt":"2026-10-28T00:00:00.000Z","createdAt":"2026-12-01T09:00:00.000Z"}
  ],
  "screeningHistory": [
    {"id":"6a1f3c2e-9b4d-4e7a-8c5f-1d2e3f4a5b61","screening":"colorectal","method":"fit_annual","date":"2023-08","result":"normal","createdAt":"2026-12-01T09:00:00.000Z","status":"active","correctsId":null},
    {"id":"7b2e4d3f-0c5e-4f8b-9d6a-2e3f4a5b6c72","screening":"colorectal","method":"fit_annual","date":"2024-09","result":"normal","createdAt":"2026-12-01T09:00:00.000Z","status":"active","correctsId":null},
    {"id":"8c3f5e4a-1d6f-4a9c-8e7b-3f4a5b6c7d83","screening":"colorectal","method":"fit_annual","date":"2025-09","result":"normal","createdAt":"2026-12-01T09:00:00.000Z","status":"active","correctsId":null}
  ],
  "documents": [],
  "reminderPreferences": [],
  "recommendationSnapshots": []
}
"""#
}
#endif
