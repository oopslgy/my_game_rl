# AGX 坦克智能体 · CNN + GRU + PPO

**参赛时只提交 [tankgame/agent.js](agent.js)。** 文件包含全局入口 `act(observation)`、地图缓存、动作生成、神经网络推理和全部推理权重。它使用标准 JavaScript，首拍选护盾，无需运行 Python 或加载外部文件。平台接口参见 [AGX 坦克大战指南](https://agx.cool/#/docs/tank)。

[对照回放](replay.html) 可以离线打开。两场比赛使用相同的地图种子 17 和相同的对手，分别由上一版线性 PPO 与新版 CNN + GRU 控制 0 号席。拖动时间轴或按左右键逐拍查看。离线成绩与线上天梯分开。

## 这次训练的结果

完成 64 轮、2,048 局，共 1,500,106 条学习决策，其中 504 局引入历史对手。验证集选中第 60 轮，该轮累计 1,920 局和 1,397,840 条决策。以下为 [完整评测](results/evaluation.json) 的摘要，每组 256 局，用相同种子、相同席位和相同对手分别测试旧版和新版。并列第一平分胜场。

| 三个对手 | 旧版第一名 | 新版第一名 | 旧版平均名次 | 新版平均名次 |
|---|---:|---:|---:|---:|
| 三个旧版 PPO | 26.2% | 51.2% | 2.50 | 1.84 |
| 采集型、进攻型、谨慎型 | 49.2% | 64.5% | 1.73 | 1.45 |
| 独立编写的疾驰、护盾、维修策略 | 58.2% | 73.4% | 1.57 | 1.39 |
| **全部 768 局** | **44.5%** | **63.0%** | **1.93** | **1.56** |

这批测试的对手组合和种子与旧项目的评测不同。旧版基线使用第一次交付的已训练权重重新实测。新版平均积分为 20.93，旧版为 18.17。新版的 205,678 次决策中，包格式故障为 0，另有 738 条游戏内拒绝。五种尺寸共 15 局交叉验证中，PyTorch 与纯 JavaScript 的 5,293 次动作全部一致，最大数值误差约 0.00000954。以上结果来自本地模拟器。

- [训练曲线数据](results/train.jsonl) · [逐局对照](results/matches.jsonl) · [推理一致性报告](results/verification.json)
- [最佳模型](results/best.pt) · [续训检查点](results/latest.pt)
- 运行环境为 Python 3.12.10、PyTorch 2.15.0、NumPy 2.5.5 和 Node.js 24.13.0。

## 本地运行

建议 Python 3.12 与 Node.js 20 或更高版本。Node.js 运行同一套游戏规则和候选动作生成器，Python / PyTorch 负责采样、奖励、网络、反向传播、对手分配、选模与导出。无需安装 npm 包。从仓库根目录执行下面的命令。虚拟环境保留在仓库根目录，激活后进入 `tankgame/` 运行本页其余命令。

```sh
test -d .venv || python3 -m venv .venv
source .venv/bin/activate
cd tankgame
python -m pip install -r requirements.txt
python verify.py
python evaluate.py
node play.js 29 replay-29.html
```

### 新一轮训练

```sh
# 快速试跑
python train.py --iterations 2 --games 4 --out trial

# 从上一版的 47 个参数热启动，训练到 run 目录
python train.py --iterations 64 --games 32 --seed 30000 --out run

# 从 run 中断点续训
python train.py --out run --resume --iterations 16

# 导出、验证、评测新的提交文件
python export.py run/best.pt --out candidate.js
python verify.py --checkpoint run/best.pt --agent candidate.js
python evaluate.py --agent candidate.js --out run/eval
```

如需接着本次训练的最后一轮继续，在项目副本执行 `python train.py --out results --resume --iterations 16`。默认训练目录 `run` 独立于交付的 `results`。训练目录内的 `best.pt` 保存验证最佳参数，`latest.pt` 保存最后一轮参数、优化器、随机数状态和最近 6 个历史策略。每次验证会重写 `current.js`，只有验证成绩改善才会更新该目录的 `agent.js`。`tankgame/agent.js` 由 `python export.py` 从 `results/best.pt` 生成。默认评测会覆盖 `results/evaluation.json` 和 `results/matches.jsonl`，可用 `--out` 更换目录。默认回放读取`tankgame/agent.js`。

## 模型与训练

1. **局部空间。** 从合法观测生成 8×7×7 的局部张量，中心是我方目的格，北方在上。8 个通道表示通行障碍、草丛、可见对手、对手炮塔方向、可见来弹、炸弹、星核和补给。两层卷积把它编码为 32 维。全图星核和维修点的 BFS 路径仍由规则计算。
2. **短期记忆。** 卷积结果拼接 32 项状态特征，输入 32 维 GRU。隐藏状态在同一席相邻决策间传递，每局首拍和每次复活清零。训练时按连续时间段反向传播，每段最多 16 次决策，段首取采样时的隐藏状态。填充区域不计入损失。GRU 有利用历史观测的能力，未针对不可见对手的位置预测做单独测试。
3. **动作。** Actor 输出 30 个移动特征权重与 22 个炮组特征权重。权重随当前局面和历史变化，输出偏置用上一版的 47 项参数与 5 个零初始化。对每个合法候选项计算分数，先选移动，再据此过滤炮组候选项。训练按概率采样，导出后取最高分。Critic 仅用于训练。全模型 15,477 个参数，推理部分 14,388 个。
4. **自我对弈。** 每四局分别安排全席学习、两席学习对两个上一版、两席学习对上一版和随机风格对手、两席学习对上一版和随机历史快照。首轮无快照时用上一版补位。第 1 轮和每 4 轮保存快照。冻结对手不会产生梯度。
5. **目标。** 奖励使用积分变化、造成伤害的 0.13 倍、净生命变化的 0.24 倍、额外星核奖励 0.25、每条拒绝扣 0.04，终局再加 2.25 × (2.5 − 名次)。奖励和排名来自本地模拟器，网络决策时仅接收该席可见的信息。
6. **优化。** PPO 使用两项动作的联合对数概率，裁剪系数 0.2，熵系数 0.004，价值损失系数 0.25。每两拍折扣 0.995，按时间间隔折算，GAE λ 为 0.95。Adam 初始学习率 0.0013，随轮数衰减。每轮 32 局，每批最多 64 段，每轮更新两遍。训练使用 CPU 单线程和固定种子，跨操作系统或框架版本可能有浮点差异。
7. **选模。** 训练从种子 30000 开始。每 4 轮和首末轮用另外 80 局验证，种子 800000 至 800079，一半对三个上一版，一半对上一版、采集型和进攻型。最大化第一名比例 − 0.35 × 平均名次 + 0.012 × 平均积分。测试种子另取 950000 至 950767。

## 线上对局对照

本次没有真实 AGX 对局日志，校验工具用本地合成日志测试。数据只在本机处理。不要把 `results/train.jsonl` 训练统计当成逐次决策日志。

```sh
# 一个席位的日志可用于检查提交文件能否处理每条观察，并在提供种子时比较初始地图
python calibrate.py seat0.jsonl --seed 17

# 同一局四个席位的完整动作与观察，可逐拍对照本地模拟器
python calibrate.py seat0.jsonl seat1.jsonl seat2.jsonl seat3.jsonl --seed 17
```

每份 JSONL 应从首拍开始，单局、单席、按 tick 递增。单席支持每行直接为观察对象。四席模式要求每行含 `observation` 与 `action`，也支持键名 `obs` 与 `packet`，对象可为 JSON 字符串。若平台导出存在额外嵌套，需在 `calibrate.py` 的 `read_log` 中映射。四席对照用记录里的原始动作推进模拟器，输出第一次偏离的 tick、席位和字段，不猜测不可见状态。该工具用于诊断，不会自动修改游戏规则或训练参数。

## 测试与边界

```sh
python -m unittest discover -s tests -v
node --test tests/*.test.js
python verify.py
```

- Python 测试检查 GRU 分步与序列推理、动作屏蔽、历史对手、各层参数更新、复活分段与日志差异定位。
- Node 测试覆盖官方种子 17 首拍样例、地图、命令队列、视野、技能、碰撞、排名与回放逻辑。回放测试用模拟画布，不验证浏览器视觉呈现。
- `verify.py` 在 5 种地图尺寸、3 个种子上执行实际提交文件，逐次核对 JavaScript 与 PyTorch 的隐藏状态、合法候选分数和动作。只对本项目可信代码运行，Node 的 vm 不能用于安全执行陌生代码。
- 本地引擎未对齐官方全局轨迹，补给顺序、边界碰撞、事件和复活时间等仍有可能存在差异。未在官方 QuickJS 沙箱做线上准入、计时或排名赛验证。
