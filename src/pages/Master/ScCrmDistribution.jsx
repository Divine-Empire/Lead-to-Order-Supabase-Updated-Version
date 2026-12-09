import React, { useState } from "react";
import StatusTabs from "../../components/StatusTabs";
import ScDistributionMaster from "./ScDistributionMaster";
import CREMgmt from "./CREMgmt";

// One sub-stage, two tabs: SC assignment rules and CRM assignment rules.
export default function ScCrmDistribution() {
  const [activeTab, setActiveTab] = useState("sc");

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      <StatusTabs
        variant="underline"
        label="Distribution type"
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: "sc", label: "SC Distribution" },
          { id: "crm", label: "CRM Distribution" },
        ]}
      />
      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab === "sc" ? <ScDistributionMaster /> : <CREMgmt />}
      </div>
    </div>
  );
}
