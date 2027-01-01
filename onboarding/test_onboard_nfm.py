from unittest.mock import MagicMock

import onboard_nfm
from onboard_nfm import desired_monitors, ACCOUNT


def aws(monkeypatch):
    clients = {n: MagicMock() for n in ("networkflowmonitor", "eks", "iam", "ec2")}
    nfm, eks, ec2 = clients["networkflowmonitor"], clients["eks"], clients["ec2"]
    nfm.list_scopes.return_value = {"scopes": [{"scopeArn": "scope"}]}
    nfm.list_monitors.return_value = {"monitors": [{"monitorName": "nfm-vpc-all"}, {"monitorName": "nfm-eks-demo"}]}
    eks.list_addons.return_value = {"addons": ["eks-pod-identity-agent", "aws-network-flow-monitoring-agent"]}
    eks.list_pod_identity_associations.return_value = {"associations": [{"serviceAccount": onboard_nfm.NFM_SA}]}
    ec2.describe_vpcs.return_value = {"Vpcs": [{"VpcId": "vpc-1"}]}
    monkeypatch.setattr(onboard_nfm.boto3, "client", lambda name, **_: clients[name])
    return clients


def test_only_the_named_clusters_are_touched(monkeypatch):
    clients = aws(monkeypatch)
    sent = []
    monkeypatch.setattr(onboard_nfm, "send_cfn", lambda event, context, status, *a, **k: sent.append((status, k or a)))
    onboard_nfm.handler({"RequestType": "Update", "ResourceProperties": {"Clusters": ["demo", "new"]}}, None)
    assert [s for s, _ in sent] == ["SUCCESS"]
    clients["eks"].list_clusters.assert_not_called()
    assert {c.kwargs["clusterName"] for c in clients["eks"].list_addons.call_args_list} == {"demo", "new"}
    # What is there already stays as it is.
    clients["eks"].create_addon.assert_not_called()
    created = [c.kwargs["monitorName"] for c in clients["networkflowmonitor"].create_monitor.call_args_list]
    assert created == ["nfm-eks-new"]


def test_without_a_list_nothing_is_guessed(monkeypatch):
    clients = aws(monkeypatch)
    sent = []
    monkeypatch.setattr(onboard_nfm, "send_cfn", lambda event, context, status, *a, **k: sent.append(status))
    onboard_nfm.handler({"RequestType": "Create", "ResourceProperties": {}}, None)
    assert sent == ["FAILED"]
    clients["eks"].create_addon.assert_not_called()
    clients["networkflowmonitor"].create_monitor.assert_not_called()


def test_desired_monitors_shapes():
    mons = desired_monitors(["demo"], ["vpc-1", "vpc-2"])
    eks = next(m for m in mons if m["monitorName"] == "nfm-eks-demo")
    assert eks["localResources"] == [{"type": "AWS::EKS::Cluster",
        "identifier": f"arn:aws:eks:ap-northeast-2:{ACCOUNT}:cluster/demo"}]
    vpc = next(m for m in mons if m["monitorName"] == "nfm-vpc-all")
    assert {"type": "AWS::EC2::VPC",
            "identifier": f"arn:aws:ec2:ap-northeast-2:{ACCOUNT}:vpc/vpc-1"} in vpc["localResources"]
