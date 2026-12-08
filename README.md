# LLM / VLM 安全论文日报

每天自动检索、按研究兴趣排序、去重，并发到飞书。已预设你的兴趣：VLM 安全共享表征优先，同时关注 LLM/VLM adversarial attacks、jailbreaks、prompt injection、backdoors、安全对齐、拒答机制与隐私攻击。

使用 Node.js 内置功能，无需安装 npm 依赖，无需付费大模型。默认每天北京时间 **14:17** 运行，最多推送 **5 篇**。不是已经上线的服务，需要先完成下面的一次配置。

## 一次配置

1. 登录 GitHub，打开 https://github.com/new 。Repository name 填 `llm-vlm-security-digest`，可见性选 **Public**，创建仓库。研究配置、去重记录和论文归档会公开；飞书凭证放 Secrets。
2. 解压程序包。在仓库页面选择 **uploading an existing file**（或 Add file → Upload files），把项目目录里面的所有文件与文件夹拖进去，包含 `.github`、`data`、`test`。提交后，仓库根目录应直接出现 `digest.mjs`、`config.json` 和 `.github/workflows/daily.yml`。不要把 ZIP 文件本身作为程序上传。
3. 点仓库 **Settings → Secrets and variables → Actions → New repository secret**，添加下面的凭证。Webhook 只填在 Secret 中。

| Secret 名称 | 内容 | 是否需要 |
|---|---|---|
| `FEISHU_WEBHOOK` | 你已经创建的飞书机器人的完整 Webhook 地址 | 必填 |
| `OPENALEX_API_KEY` | https://openalex.org/settings/api 中的免费 API key，账号邮箱须已验证 | 建议填写，提升免费检索额度 |
| `FEISHU_SIGNING_SECRET` | 如果飞书机器人开了签名校验，填写对应密钥 | 仅开了签名时需要 |

飞书机器人设置关键词 **论文**，程序每条消息均包含该词。若已配置 IP 白名单，GitHub 托管运行器的出口 IP 可能不固定；可使用飞书的关键词或签名校验配置。

4. 进入仓库 **Actions**，如有提示，启用工作流。选择 **LLM-VLM 安全论文日报 → Run workflow**，mode 选择 **test**，运行后群里应收到连接测试消息。
5. 再点 **Run workflow**，mode 选择 **preview**。只检索，不发消息，也不消耗去重记录；点开本次运行的 **Summary** 可看结果与数据源状态。
6. 确认结果后，mode 选 **run**，即可立即发送首份真实日报。以后默认分支上的定时任务会自动运行。

如果操作界面为英文，保持上述英文选项即可。日常不需要打开电脑运行此程序。

## 找哪些论文

- **arXiv**：每天读取官方 cs.CL、cs.CV、cs.CR、cs.AI、cs.LG 合并订阅源，再按模型与安全语境筛选。订阅源失败时，使用 API 回看近 10 天新提交作为备用。订阅源主要覆盖最新一批公告，错过的历史条目由 OpenAlex 的较长检索窗口补充，不能保证漏跑后的 arXiv 全量回补。
- **OpenAlex**：检索近 90 天的相关论文，覆盖已收录的预印本、期刊与会议记录。较长回看窗口用于容纳索引延迟。
- **Crossref**：另外检查 TIFS（1556-6013）、TDSC（1545-5971）、TPAMI（0162-8828）的近 14 天索引更新，补充新发表或延迟登记的记录。
- **关注来源加分**：TIFS、TDSC、TPAMI；IEEE S&P、USENIX Security、CCS、NDSS；NeurIPS、ICML、ICLR、COLM；CVPR、ICCV、ECCV、ACM MM；ACL、EMNLP、NAACL；AAAI、IJCAI、KDD、WWW、AISTATS。来源是排序加分项，高相关论文不因来源不在此表而被排除。这不是“所有顶会”的完整名单，也不能保证穷尽所有官网论文。

筛选要求同时匹配 **明确的 LLM/VLM 模型信号 + 安全研究语境**。单独的 multimodal、CLIP、临床 safety 不能通过筛选。额外给 representation、shared/common subspace、refusal direction、activation、steering、mechanistic interpretability、transferability、cross-model/cross-modal 等线索加分。

VLM 安全表征优先，其次 LLM 安全表征，再次其他相关安全研究。每次最多一篇综述。采用透明的关键词规则打分，没有付费模型或语义嵌入服务；匹配点是检索线索，不是对论文贡献的人工判断。

## 你收到什么

标题、论文日期、数据库标注的发表状态、出处、中文匹配点、原文摘要节选、原文地址，以及摘要中明确给出的 GitHub/GitLab/Hugging Face 链接（未验证链接可用性）。缺少摘要时会明确标注，按标题筛选。第一版不自动生成中文全文解读。

“本次推荐”指近期范围内尚未推送的论文，不代表全是当天发表。没有合适论文时会发送无新增通知；部分数据源失败、候选数量超过抓取上限时会在日报中注明。全部数据源失败会报告检索失败，不会伪装成没有新论文。

通过 DOI、去除版本号的 arXiv ID、标准化后的相同标题去重。预印本后来有数据库确认的正式发表信息，会再提醒一次。标题大幅变化且无共同标识符时，仍可能重复。

## 免费范围与运行限制

- GitHub 公开仓库的标准运行器免费；本配置使用 `ubuntu-latest`，没有付费大型运行器和付费 AI API。
- OpenAlex 的普通查询可无 key 使用；免费 key 提升额度。程序每天请求量较小，不需要充值，额度耗尽会显示数据源失败。
- 期刊与会议收录有延迟；跨多个目录也无法保证全覆盖。每条 arXiv/OpenAlex 查询最多 3 页、每页 100 篇；Crossref 每刊最多 100 条索引更新，超限会注明。
- GitHub 定时任务可能延迟或漏跑；公开仓库连续 60 天没有活动会暂停定时任务。本工作流会把成功发送的日报和去重记录提交回仓库，形成有用的持续归档；仍建议偶尔检查是否运行成功。
- 只有飞书明确返回成功，才会修改 `data/state.json`。如果飞书响应超时但实际送达，或者发送成功后仓库保存失败，手动重跑可能重复，请先检查群消息和运行日志。
- 程序没有发布到 GitHub，也没有默认飞书地址；部署并 test/run 成功后才代表端到端接通。

## 修改与本地检查

`config.json` 可修改每天篇数、检索词、来源偏好。运行时间在 `.github/workflows/daily.yml` 的 cron 中，使用 UTC：`17 6 * * *` 对应北京时间 14:17。

```text
node --test                          # 验证筛选、去重与消息错误处理
node digest.mjs --mode preview       # 全量检索预览，不发送
node digest.mjs --dry-run --quick    # 每查询只抓少量，用于联网检查
node digest.mjs --mode test          # 读取环境变量，向飞书发连接测试
node digest.mjs --mode run           # 正式检索并推送
```

需要 Node.js 22 或更新版本，GitHub 工作流使用 Node.js 24。`output/` 保存本地预览，不纳入 Git；`data/digests/` 保存已推送日报，`data/state.json` 保存去重记录。

## 官方依据

- arXiv API：https://info.arxiv.org/help/api/user-manual.html
- OpenAlex 检索：https://help.openalex.org/api/searching/
- OpenAlex 免费额度：https://help.openalex.org/access/pricing/
- Crossref API：https://www.crossref.org/documentation/retrieve-metadata/rest-api/
- GitHub 免费规则：https://docs.github.com/en/actions/concepts/billing-and-usage
- GitHub 定时限制：https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
- 飞书自定义机器人：https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN
